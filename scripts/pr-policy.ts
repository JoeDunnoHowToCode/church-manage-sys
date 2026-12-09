// PR 規則檢查（不用 AI）：規則 R1–R5 見 plans/agent-workflow.md 的 3.2。
// check() 是純函式：輸入 PR 與它連到的 issue，回傳沒通過的規則清單（空清單代表全部通過）。
// 讀 GitHub 的部分放在檔案最後的 main()，和規則分開，規則才能用 node --test 測。

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

// 門檻 1（資料庫結構）與門檻 6（新增套件）會改到的檔案：改到就要在 issue 宣告
const THRESHOLD_PATHS = ['db/', 'package-lock.json'];

// 段落裡只寫這些，當作沒寫
const EMPTY = ['', '無', '-', 'n/a', 'none'];

/**
 * 取出 markdown 裡「## title」底下的文字，到下一個「## 」為止；沒有這段就回傳空字串。
 * 範本在每段標題下留了 <!-- 說明 -->，那不是使用者寫的內容，先去掉。
 */
function section(body: string, title: string): string {
  const lines = body.split('\n');
  const start = lines.findIndex((line) => /^##\s/.test(line) && line.replace(/^##\s*/, '').trim() === title);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end))
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
}

function declared(body: string, title: string): boolean {
  return !EMPTY.includes(section(body, title).toLowerCase());
}

// 降低檢查標準：新增這些字樣，代表某個檢查被關掉或略過（node:test 用 skip、todo 選項或 .skip()）
const SUPPRESSIONS = /@ts-ignore|@ts-expect-error|eslint-disable|\bskip\s*:|\.skip\(|\btodo\s*:/;
// 改到這些檢查設定檔也算
const CHECK_CONFIG_PATHS = ['.github/workflows/', 'tsconfig.json'];

function weakensChecks(pr: PullRequest): boolean {
  return (
    pr.addedLines.some((line) => SUPPRESSIONS.test(line)) ||
    pr.changedFiles.some((file) => CHECK_CONFIG_PATHS.some((path) => file.startsWith(path)))
  );
}

// 改到畫面：PR 內文要有「## 截圖」，寫清楚在哪裡看
const UI_PATHS = ['public/'];

/** 回傳沒通過的規則，每項是「規則代號：原因」。 */
export function check(pr: PullRequest, issue: Issue | null): string[] {
  const failures: string[] = [];
  if (linkedIssueNumber(pr.body) === null) {
    failures.push('R1：PR 內文沒有連到 issue（要寫 Closes #編號）');
  }
  if (issue !== null && !issue.labels.some((label) => AUTHORIZED_LABELS.includes(label))) {
    failures.push(`R2：issue #${issue.number} 沒有 approved 或 from-plan 標籤`);
  }
  const touched = pr.changedFiles.filter((file) => THRESHOLD_PATHS.some((path) => file.startsWith(path)));
  if (issue !== null && touched.length > 0 && !declared(issue.body, '需要核准的項目')) {
    failures.push(`R3：改到 ${touched.join(', ')}，但 issue 的「需要核准的項目」沒寫`);
  }
  if (issue !== null && weakensChecks(pr) && !declared(issue.body, '檢查變更')) {
    failures.push('R4：PR 放寬或略過了檢查，但 issue 的「檢查變更」沒寫理由');
  }
  const uiChanged = pr.changedFiles.some((file) => UI_PATHS.some((path) => file.startsWith(path)));
  const shots = section(pr.body, '截圖');
  // 「寫了位置」＝提到 session 或寫了檔案路徑
  if (uiChanged && !(shots.toLowerCase().includes('session') || shots.includes('/'))) {
    failures.push('R5：改到畫面（public/），但 PR 內文的「## 截圖」沒寫截圖在哪裡、怎麼看');
  }
  return failures;
}

/** 從 GitHub 給的 diff（patch）取出新增的行：以 + 開頭、但不是檔頭的 +++。 */
export function addedLines(patch: string): string[] {
  return patch
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1));
}

// ---- 以下是讀 GitHub 的部分（在 GitHub Actions 裡跑），規則都在上面 ----

/** 用 gh CLI 呼叫 GitHub API；GitHub Actions 的機器已經裝好 gh，用 GH_TOKEN 驗證。 */
function gh(path: string): unknown {
  const out = execFileSync('gh', ['api', '--paginate', '--slurp', path], { encoding: 'utf8' });
  const pages = JSON.parse(out) as unknown[];
  // --slurp 把每一頁包成清單；清單型的回應要攤平，單一物件就取第一頁
  return Array.isArray(pages[0]) ? pages.flat() : pages[0];
}

interface GitHubFile {
  filename: string;
  patch?: string;
}

interface GitHubIssue {
  body: string | null;
  labels: { name: string }[];
}

function main(): number {
  const repo = process.env.GITHUB_REPOSITORY;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!repo || !eventPath) throw new Error('要在 GitHub Actions 裡跑（缺 GITHUB_REPOSITORY 或 GITHUB_EVENT_PATH）');
  const event = JSON.parse(readFileSync(eventPath, 'utf8')) as { pull_request: { number: number; body: string | null } };
  const files = gh(`repos/${repo}/pulls/${event.pull_request.number}/files`) as GitHubFile[];
  const pr: PullRequest = {
    body: event.pull_request.body ?? '',
    changedFiles: files.map((file) => file.filename),
    addedLines: files.flatMap((file) => addedLines(file.patch ?? '')),
  };
  const number = linkedIssueNumber(pr.body);
  let issue: Issue | null = null;
  if (number !== null) {
    const data = gh(`repos/${repo}/issues/${number}`) as GitHubIssue;
    issue = { number, body: data.body ?? '', labels: data.labels.map((label) => label.name) };
  }
  const failures = check(pr, issue);
  for (const failure of failures) console.log(`::error::${failure}`); // GitHub 會把 ::error:: 開頭的行標成紅色錯誤
  if (failures.length === 0) console.log('pr-policy：R1–R5 全部通過');
  return failures.length === 0 ? 0 : 1;
}

// 直接用 node 執行才跑 main()；測試 import 這個檔案時不跑
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
