// claude-review 的次數上限：決定這次要不要呼叫 Claude。規則見 plans/review-cap.md。
// shouldReview()、countPriorReviews() 是純函式，用 node --test 測；讀 GitHub 的部分在檔案最後的 main()。

import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

// ---- 以下是讀 GitHub 的部分（在 GitHub Actions 裡跑），規則都在上面 ----

function main(): void {
  const { GITHUB_REPOSITORY: repo, GITHUB_EVENT_PATH: eventPath, GITHUB_RUN_ID: runId, GITHUB_OUTPUT: output } = process.env;
  if (!repo || !eventPath || !runId || !output) {
    throw new Error('要在 GitHub Actions 裡跑（缺 GITHUB_REPOSITORY、GITHUB_EVENT_PATH、GITHUB_RUN_ID 或 GITHUB_OUTPUT）');
  }
  const event = JSON.parse(readFileSync(eventPath, 'utf8')) as {
    action: string;
    pull_request: { number: number; head: { ref: string } };
  };
  // 讀不到執行紀錄時 execFileSync 會丟出錯誤，這一步失敗；不能當作 0 次，否則會一直審下去。
  const out = execFileSync(
    'gh',
    [
      'api',
      '--paginate',
      '--slurp',
      `repos/${repo}/actions/workflows/claude-review.yml/runs?event=pull_request&branch=${encodeURIComponent(event.pull_request.head.ref)}&per_page=100`,
    ],
    { encoding: 'utf8' },
  );
  const runs = (JSON.parse(out) as { workflow_runs: WorkflowRun[] }[]).flatMap((page) => page.workflow_runs);
  const decision = shouldReview(event.action, countPriorReviews(runs, event.pull_request.number, Number(runId)));
  console.log(`${event.action}：${decision.reason}`);
  appendFileSync(output, `run=${decision.run}\nreason=${decision.reason}\n`);
}

// 直接用 node 執行才跑 main()；測試 import 這個檔案時不跑
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
