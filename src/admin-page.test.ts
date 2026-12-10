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
