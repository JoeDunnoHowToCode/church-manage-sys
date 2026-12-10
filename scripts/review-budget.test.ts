import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldReview } from './review-budget.ts';

test('開啟 PR 時，之前沒審過，要跑', () => {
  assert.equal(shouldReview('opened', 0).run, true);
});
