// PR 規則檢查（不用 AI）：規則 R1–R5 見 plans/agent-workflow.md 的 3.2。
// check() 是純函式：輸入 PR 與它連到的 issue，回傳沒通過的規則清單（空清單代表全部通過）。
// 讀 GitHub 的部分放在檔案最後的 main()，和規則分開，規則才能用 node --test 測。

// GitHub 認得的關鍵字：Closes #7、Fixes #7、Resolves #7（大小寫、單複數都可以）
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i;

/** 從 PR 內文找出它要關閉的 issue 編號；沒有就回傳 null。 */
export function linkedIssueNumber(prBody: string): number | null {
  const match = CLOSING.exec(prBody);
  return match ? Number(match[1]) : null;
}

export interface PullRequest {
  body: string;
  changedFiles: string[];
  addedLines: string[]; // diff 裡新增的每一行（不含開頭的 +）
}

export interface Issue {
  number: number;
  body: string;
  labels: string[];
}

// 有這兩個標籤之一，代表使用者授權過：approved＝使用者核准 agent 自己發現的 issue；
// from-plan＝issue 來自使用者核准過的計畫
const AUTHORIZED_LABELS = ['approved', 'from-plan'];

/** 回傳沒通過的規則，每項是「規則代號：原因」。 */
export function check(pr: PullRequest, issue: Issue | null): string[] {
  const failures: string[] = [];
  if (linkedIssueNumber(pr.body) === null) {
    failures.push('R1：PR 內文沒有連到 issue（要寫 Closes #編號）');
  }
  if (issue !== null && !issue.labels.some((label) => AUTHORIZED_LABELS.includes(label))) {
    failures.push(`R2：issue #${issue.number} 沒有 approved 或 from-plan 標籤`);
  }
  return failures;
}
