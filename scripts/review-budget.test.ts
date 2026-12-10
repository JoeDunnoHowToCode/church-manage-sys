import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countPriorReviews, shouldReview } from './review-budget.ts';

test('開啟 PR 時，之前沒審過，要跑', () => {
  assert.equal(shouldReview('opened', 0).run, true);
});

test('push 新 commit 時，之前已審過 3 次，不跑，原因寫出上限與怎麼手動重審', () => {
  const decision = shouldReview('synchronize', 3);

  assert.equal(decision.run, false);
  assert.match(decision.reason, /已自動審查 3 次/);
  assert.match(decision.reason, /切草稿再切回可審查/);
});

test('push 新 commit 時，之前審過 2 次，第 3 次要跑', () => {
  assert.equal(shouldReview('synchronize', 2).run, true);
});

// 切草稿再切回來是人親自要求的重審，不受自動重審的上限限制。
test('切草稿再切回可審查時，之前已審過 5 次，照樣要跑', () => {
  assert.equal(shouldReview('ready_for_review', 5).run, true);
});

test('數次數只算這個 PR 跑完的（成功或失敗），排除被取消的、別的 PR 和目前這次', () => {
  const pr = (number: number) => [{ number }];
  const runs = [
    { id: 1, status: 'completed', conclusion: 'failure', pull_requests: pr(7) },
    { id: 2, status: 'completed', conclusion: 'success', pull_requests: pr(7) },
    { id: 3, status: 'completed', conclusion: 'cancelled', pull_requests: pr(7) },
    { id: 4, status: 'completed', conclusion: 'success', pull_requests: pr(9) },
    { id: 5, status: 'in_progress', conclusion: null, pull_requests: pr(7) },
  ];

  assert.equal(countPriorReviews(runs, 7, 5), 2);
});
