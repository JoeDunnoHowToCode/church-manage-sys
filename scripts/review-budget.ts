// claude-review 的次數上限：決定這次要不要呼叫 Claude。規則見 plans/review-cap.md。

// 每個 PR 最多審查的次數，開啟那次算第 1 次。
export const LIMIT = 3;

export interface Decision {
  run: boolean;
  reason: string;
}

/** action 是 GitHub pull_request 事件的種類；priorReviews 是這個 PR 之前跑完的審查次數。 */
export function shouldReview(action: string, priorReviews: number): Decision {
  // 只有 push 新 commit（synchronize）是自動重審；開啟、重新開啟、切回可審查都是人要求的，一定跑。
  if (action === 'synchronize' && priorReviews >= LIMIT) {
    return {
      run: false,
      reason: `這個 PR 已自動審查 ${priorReviews} 次（上限 ${LIMIT} 次），不再自動重審。要再審請在 PR 頁面切草稿再切回可審查。`,
    };
  }
  return { run: true, reason: `之前已審查 ${priorReviews} 次` };
}

// GitHub「列出工作流程執行紀錄」API 回傳的欄位中，用得到的部分。
export interface WorkflowRun {
  id: number;
  status: string;
  conclusion: string | null;
  pull_requests: { number: number }[];
}

/** 這個 PR 之前跑完的審查次數。被取消的不算：連續 push 時只有最後一次真的審完。 */
export function countPriorReviews(runs: WorkflowRun[], prNumber: number, currentRunId: number): number {
  return runs.filter(
    (run) =>
      run.id !== currentRunId &&
      run.status === 'completed' &&
      (run.conclusion === 'success' || run.conclusion === 'failure') &&
      run.pull_requests.some((pr) => pr.number === prNumber),
  ).length;
}
