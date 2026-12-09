import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, linkedIssueNumber } from './pr-policy.ts';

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
