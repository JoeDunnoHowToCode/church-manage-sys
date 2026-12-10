// claude-review 的次數上限：決定這次要不要呼叫 Claude。規則見 plans/review-cap.md。

export interface Decision {
  run: boolean;
  reason: string;
}

/** action 是 GitHub pull_request 事件的種類；priorReviews 是這個 PR 之前跑完的審查次數。 */
export function shouldReview(action: string, priorReviews: number): Decision {
  return { run: true, reason: `之前已審查 ${priorReviews} 次` };
}
