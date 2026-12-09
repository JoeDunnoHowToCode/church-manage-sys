import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedLines, check, linkedIssueNumber } from './pr-policy.ts';

test('從 PR 內文找出 Closes、Fixes、Resolves 連到的 issue 編號，大小寫都可以', () => {
  assert.equal(linkedIssueNumber('Closes #7'), 7);
  assert.equal(linkedIssueNumber('說明\n\nfixes #12'), 12);
  assert.equal(linkedIssueNumber('RESOLVED #3'), 3);
});

test('PR 內文沒有連到 issue 時回傳 null', () => {
  assert.equal(linkedIssueNumber('只是提到 #7，沒有 Closes'), null);
});

test('R1：PR 沒有連到 issue 時失敗', () => {
  const pr = { body: '做了一些事', changedFiles: [], addedLines: [] };
  const failures = check(pr, null);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^R1：/);
});

test('R2：issue 沒有 approved 或 from-plan 標籤時失敗', () => {
  const pr = { body: 'Closes #5', changedFiles: [], addedLines: [] };
  const issue = { number: 5, body: '', labels: ['needs-approval'] };
  const failures = check(pr, issue);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^R2：issue #5/);
});

test('R2：issue 有 approved 或 from-plan 其中之一就通過', () => {
  const pr = { body: 'Closes #5', changedFiles: [], addedLines: [] };
  assert.deepEqual(check(pr, { number: 5, body: '', labels: ['approved'] }), []);
  assert.deepEqual(check(pr, { number: 5, body: '', labels: ['from-plan'] }), []);
});

test('R3：改到 db/ 或 package-lock.json，但「需要核准的項目」寫「無」或空白時失敗', () => {
  const pr = { body: 'Closes #5', changedFiles: ['db/migrations/004-x.sql', 'package-lock.json'], addedLines: [] };
  for (const declared of ['無', '']) {
    const issue = { number: 5, body: `## 需要核准的項目\n${declared}\n\n## 檢查變更\n無`, labels: ['from-plan'] };
    const failures = check(pr, issue);
    assert.equal(failures.length, 1, `「${declared}」應該算沒寫`);
    assert.match(failures[0], /^R3：改到 db\/migrations\/004-x\.sql, package-lock\.json/);
  }
});

test('R3：「需要核准的項目」有寫時通過', () => {
  const pr = { body: 'Closes #5', changedFiles: ['db/migrations/004-x.sql'], addedLines: [] };
  const issue = { number: 5, body: '## 需要核准的項目\n門檻 1：新增欄位\n\n## 檢查變更\n無', labels: ['from-plan'] };
  assert.deepEqual(check(pr, issue), []);
});

test('R3：段落裡範本留下的 <!-- 說明 --> 註解不算有寫', () => {
  const pr = { body: 'Closes #5', changedFiles: ['package-lock.json'], addedLines: [] };
  const body = '## 需要核准的項目\n<!-- 碰到門檻就寫在這裡；沒有寫「無」 -->\n無\n\n## 檢查變更\n<!-- 說明 -->\n無';
  const failures = check(pr, { number: 5, body, labels: ['from-plan'] });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^R3：/);
});

test('R4：新增 @ts-ignore 之類略過檢查的字樣，但「檢查變更」沒寫時失敗', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n無', labels: ['from-plan'] };
  const added = [
    '// @ts-ignore',
    '// @ts-expect-error 型別不合',
    '/* eslint-disable */',
    "test('x', { skip: true }, () => {});",
    "test.skip('x', () => {});",
    "test('x', { todo: '之後再做' });",
  ];
  for (const line of added) {
    const failures = check({ body: 'Closes #5', changedFiles: ['src/a.ts'], addedLines: [line] }, issue);
    assert.equal(failures.length, 1, `應該抓到：${line}`);
    assert.match(failures[0], /^R4：/);
  }
});

test('R4：改到 workflow 或 tsconfig.json，但「檢查變更」沒寫時失敗', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n無', labels: ['from-plan'] };
  for (const file of ['.github/workflows/ci.yml', 'tsconfig.json']) {
    const failures = check({ body: 'Closes #5', changedFiles: [file], addedLines: [] }, issue);
    assert.equal(failures.length, 1, `應該抓到：${file}`);
    assert.match(failures[0], /^R4：/);
  }
});

test('R4：「檢查變更」有寫理由時通過', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n新增 CI，不放寬任何檢查', labels: ['from-plan'] };
  const pr = { body: 'Closes #5', changedFiles: ['.github/workflows/ci.yml'], addedLines: ['// @ts-ignore'] };
  assert.deepEqual(check(pr, issue), []);
});

test('R4：一般程式碼裡剛好出現 skip、todo 這些單字，不會被誤判', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n無', labels: ['from-plan'] };
  const added = ['const skipped = rows.filter(isEmpty);', '// skip the header row', 'function skipWeek() {}', "const todoList = ['a'];"];
  const pr = { body: 'Closes #5', changedFiles: ['src/a.ts'], addedLines: added };
  assert.deepEqual(check(pr, issue), []);
});

test('R5：改到 public/ 但「## 截圖」沒寫位置時失敗', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n無', labels: ['from-plan'] };
  for (const body of ['Closes #5', 'Closes #5\n\n## 截圖\n之後補']) {
    const failures = check({ body, changedFiles: ['public/admin.html'], addedLines: [] }, issue);
    assert.equal(failures.length, 1, `應該抓到：${body}`);
    assert.match(failures[0], /^R5：/);
  }
});

test('R5：「## 截圖」寫了檔案路徑或 session 時通過', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n無', labels: ['from-plan'] };
  for (const shots of ['- 檔案位置：screenshots/pr-3/', '- 在哪裡看：Claude Code 桌面 App 的 session']) {
    const pr = { body: `Closes #5\n\n## 截圖\n${shots}`, changedFiles: ['public/admin.html'], addedLines: [] };
    assert.deepEqual(check(pr, issue), [], `應該通過：${shots}`);
  }
});

test('R5：「## 截圖」只剩範本的 <!-- 說明 --> 註解時失敗', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n無\n\n## 檢查變更\n無', labels: ['from-plan'] };
  const body = 'Closes #5\n\n## 截圖\n<!-- 格式：\n- 在哪裡看：Claude Code 桌面 App，session「名稱」\n- 檔案位置：screenshots/pr-編號/\n-->';
  const failures = check({ body, changedFiles: ['public/admin.html'], addedLines: [] }, issue);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^R5：/);
});

test('全部規則都通過時回傳空清單', () => {
  const issue = { number: 5, body: '## 需要核准的項目\n門檻 6：新增套件 x\n\n## 檢查變更\n新增 CI', labels: ['approved'] };
  const pr = {
    body: 'Closes #5\n\n## 截圖\n- 檔案位置：screenshots/pr-5/',
    changedFiles: ['package-lock.json', 'db/migrations/004-x.sql', '.github/workflows/ci.yml', 'public/admin.html'],
    addedLines: ['// @ts-expect-error 第三方型別有誤'],
  };
  assert.deepEqual(check(pr, issue), []);
});

test('從 diff 取出新增的行，不含開頭的 + 與 +++ 檔頭', () => {
  const patch = '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n const b = 3;\n++x;';
  assert.deepEqual(addedLines(patch), ['const a = 2;', '+x;']);
});
