// 團契設定頁（public/liff.html）的版面檢查：讀 HTML 文字，不跑瀏覽器。
// 點進詳細頁、暫停開關、已儲存提示要在瀏覽器裡跑 JavaScript 才看得到，改用展示版實測（見 plans/liff-settings.md 第 4 節）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/liff.html', import.meta.url), 'utf8');

test('程式用到的每個 id，在 HTML 裡都剛好出現一次', () => {
  const script = html.slice(html.indexOf('<script>'));
  const used = new Set([...script.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]));
  assert.ok(used.size > 15, '應該找得到程式用到的 id');
  for (const id of used) {
    const count = html.split(`id="${id}"`).length - 1;
    assert.equal(count, 1, `id="${id}" 出現 ${count} 次`);
  }
});

test('首頁依序是本週、固定聚會、其他聚會、團契消息', () => {
  const order = ['sec-week', 'sec-rules', 'sec-meetings', 'sec-messages'].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(order.every((at) => at > 0), '四個區塊都要有');
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('「沒有異動」在本週區塊裡', () => {
  const week = html.slice(html.indexOf('id="sec-week"'), html.indexOf('</section>', html.indexOf('id="sec-week"')));
  assert.match(week, /id="ok"[^>]*>沒有異動</);
});
