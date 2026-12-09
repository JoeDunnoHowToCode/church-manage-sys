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
