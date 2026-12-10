// 幹事後台（public/admin.html）的版面檢查：讀 HTML 文字，不跑瀏覽器。
// 分頁切換要在瀏覽器裡跑 JavaScript 才看得到，改用內建瀏覽器實測（見 plans/admin-tabs.md 第 3 節）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');

test('程式用到的每個 id，在 HTML 裡都剛好出現一次', () => {
  const script = html.slice(html.indexOf('<script>'));
  const used = new Set([...script.matchAll(/(?:\$|\bon)\('([\w-]+)'/g)].map((m) => m[1]));
  assert.ok(used.size > 30, '應該找得到程式用到的 id');
  for (const id of used) {
    const count = html.split(`id="${id}"`).length - 1;
    assert.equal(count, 1, `id="${id}" 出現 ${count} 次`);
  }
});

test('頂列有四個分頁，依序是本週、週報內容、單位與成員、設定', () => {
  const tabs = [...html.matchAll(/<a\b([^>]*\brole="tab"[^>]*)>([^<]*)/g)].map((m) => [
    /href="([^"]*)"/.exec(m[1])?.[1],
    m[2].trim(),
  ]);
  assert.deepEqual(tabs, [
    ['#week', '本週'],
    ['#content', '週報內容'],
    ['#setup', '單位與成員'],
    ['#settings', '設定'],
  ]);
});

/** 取出 <section id="tab-…"> 的內容；分頁裡不再包 section，所以找到下一個 </section> 就是結尾。 */
function panel(name: string): string {
  const start = html.indexOf(`<section id="tab-${name}"`);
  assert.notEqual(start, -1, `找不到 <section id="tab-${name}">`);
  return html.slice(start, html.indexOf('</section>', start));
}

function assertInPanel(name: string, ids: string[]) {
  const body = panel(name);
  const missing = ids.filter((id) => !body.includes(`id="${id}"`));
  assert.deepEqual(missing, [], `分頁 ${name} 少了這些元素`);
}

test('「本週」分頁放出刊、預覽、狀態、未確認單位、改過項目、重新開放、節期', () => {
  assertInPanel('week', ['generate', 'open', 'open-printed', 'status', 'fill-rate', 'pending', 'changed', 'reopen-at', 'reopen', 'occasion', 'save-occasion']);
});

test('「週報內容」分頁放項目表格、新增表單、佔位區塊', () => {
  assertInPanel('content', ['items', 'form-title', 'item-form', 'placeholders']);
});

test('「單位與成員」分頁放單位清單與新增、成員綁定', () => {
  assertInPanel('setup', ['units', 'unit-name', 'add-unit', 'members', 'm-line', 'add-member']);
});

test('「設定」分頁放重複規則、出刊版本保留期限、匯出 CSV、全庫備份', () => {
  assertInPanel('settings', ['rules', 'add-rule', 'retention', 'csv', 'dump']);
});

/** 取出 id 對應那個標籤的 class 屬性。 */
function classOf(id: string): string[] {
  const tag = new RegExp(`<[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? '';
  return (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/);
}

test('按鈕分三級：標記已出刊是主要、預覽列印是次要、重新整理／CSV／備份是不常用', () => {
  assert.ok(classOf('generate').includes('primary'), 'generate 要是 primary');
  assert.ok(classOf('open').includes('ghost'), 'open 要是 ghost');
  for (const id of ['reload', 'csv', 'dump']) {
    assert.ok(classOf(id).includes('quiet'), `${id} 要是 quiet，現在是 ${classOf(id).join(' ')}`);
  }
});

test('主日選單與重新整理在頂列，切到哪個分頁都看得到', () => {
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  for (const id of ['pick', 'reload']) assert.ok(header.includes(`id="${id}"`), `${id} 要在 <header> 裡`);
});

test('重新開放與節期收在「本週調整」裡，預設是收起來的', () => {
  const week = panel('week');
  const start = week.indexOf('<details');
  assert.notEqual(start, -1, '「本週」分頁要有 <details>');
  const details = week.slice(start, week.indexOf('</details>', start));
  assert.doesNotMatch(details.slice(0, details.indexOf('>')), /\bopen\b/, '預設要收起來');
  assert.match(details, /<summary>本週調整/);
  for (const id of ['reopen-at', 'reopen', 'occasion', 'save-occasion']) assert.ok(details.includes(`id="${id}"`), `${id} 要在本週調整裡`);
});
