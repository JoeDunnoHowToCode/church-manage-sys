# 計畫：導入 scholarship-agent 的檢查流程

狀態：**完成（2026-12-10）。** issue #2，PR #3（已合併）。
建立日期：2026-12-09　｜　分支：`ci/agent-workflow`（從 `master` 開出）
軌道：一般功能（Gate 1–3）。
參考來源：`~/Develop/scholarship-agent` 的 `.github/`、`scripts/pr_policy.py`、`.githooks/`、`CLAUDE.md`、`docs/agent-workflow-plan.md`。

---

## 1. 你的選擇（2026-12-09）

你回「全部」，代表以下幾項全部導入。其中幾項屬於你的門檻，這裡記錄為已同意：

| 項目 | 屬於哪個門檻 | 內容 |
| --- | --- | --- |
| CI：安裝、測試、型別檢查 | 6 新增套件 | 新增開發用套件 `typescript`、`@types/node`，只用來做型別檢查，不影響執行 |
| pr-policy（不用 AI 的規則檢查） | 8 全專案規矩 | 以後每個 PR 都要連到一個有 `approved` 或 `from-plan` 標籤的 issue |
| claude-review（AI 審查） | 5 花錢 | 每個 PR 開啟時呼叫一次 Claude API（Sonnet，最多 30 輪） |
| 分支保護規則 | 安全設定 | `master` 只能透過 PR 合併，4 個檢查都要通過 |
| commit 前掃金鑰（gitleaks） | — | 本機的 commit 前檢查 |
| issue／PR 範本、`CLAUDE.md` 工作流程 | 8 全專案規矩 | 同上，先有 issue 才動工 |

---

## 2. 需要你親手做的事（我不能代做）

1. **API 金鑰與花費上限**：在 Claude Console 建一把 key 並設定 workspace 花費上限，再存成這個 repo 的 secret `ANTHROPIC_API_KEY`。也可以沿用 scholarship-agent 那把 key 所在的 workspace，但 secret 要在這個 repo 另外存一次。
   - 指令：`gh secret set ANTHROPIC_API_KEY --repo JoeDunnoHowToCode/church-manage-sys`（執行後會請你貼上 key）
2. **安裝 gitleaks**：執行 `brew install gitleaks`。
3. **合併 PR**：照你的規則，合併一律由你按。

---

## 3. 設計草圖

### 3.1 CI（`.github/workflows/ci.yml`）

- 一個 job，名稱 `test`：
  1. checkout
  2. setup-node（Node 24，對應 `package.json` 的 `engines`）
  3. `npm ci`
  4. `npm test`
  5. `npm run typecheck`
- 觸發時機：推送到 `master`，以及所有 PR。權限只讀。
- 跟 scholarship-agent 一樣，actions 固定到特定 commit SHA。我會照抄那邊已經查過的 SHA：checkout v7.0.1、setup-node v7.1.0。
- 型別檢查：
  - 新增 `tsconfig.json`，設定為只檢查、不輸出（`noEmit`），並允許 `.ts` 副檔名的 import（專案現在就是這樣寫）。
  - 只開 Node 原生 TypeScript 支援的語法限制（`erasableSyntaxOnly`），配合 `strict`。
  - `package.json` 加上 `"typecheck": "tsc --noEmit"`。
- 未知風險：現有程式第一次做型別檢查，可能會冒出錯誤。處理原則：
  - 修程式，不關檢查
  - 錯誤很多時先停下來告訴你數量和種類

### 3.2 pr-policy（`.github/workflows/pr-policy.yml` 與 `scripts/pr-policy.ts`）

- 規則照搬 R1–R5，但改用 TypeScript 寫，用 Node 執行。這樣規則的測試可以跟著 `npm test` 一起跑，不必為了一支腳本另外準備 Python 環境。
- 結構照抄：`check()` 是純函式，讀 GitHub 的部分放在最後的 `main()`。

| 規則 | 內容 | 這個專案的檔案路徑 |
| --- | --- | --- |
| R1 | PR 內文要有 `Closes #編號` | — |
| R2 | 連到的 issue 要有 `approved` 或 `from-plan` 標籤 | — |
| R3 | 改到門檻檔案，issue 的「需要核准的項目」要寫 | `db/`（資料表）、`package-lock.json`（套件） |
| R4 | 放寬或略過檢查，issue 的「檢查變更」要寫理由 | 新增 `@ts-ignore`、`@ts-expect-error`、`eslint-disable`、`skip:`、`.skip(`、`todo:`；或改到 `.github/workflows/`、`tsconfig.json` |
| R5 | 改到畫面，PR 內文的「## 截圖」要寫在哪裡看 | `public/` |

### 3.3 claude-review（`.github/workflows/claude-review.yml`）

- 照搬：模型 `claude-sonnet-5-5`、`--max-turns 30`、`timeout-minutes: 15`、同一個 PR 只跑最新一次，結論是 FAIL 就讓檢查失敗。
- 審查分類照搬：bug、missed-update、scope、weakened-test、new-convention。
- 沒有 secret 或 API 出錯時，檢查會失敗並提示到 Actions 重跑，不會默默通過。

### 3.4 分支保護（GitHub ruleset，套用在 `master`）

- 照抄 scholarship-agent 的設定：
  - 禁止刪除分支、禁止強制推送
  - 只能透過 PR 合併，必要審核人數 0（單人開發，自己不能核准自己的 PR）
  - 必須通過的檢查：`test`、`pr-policy`、`claude-review`，並綁定 GitHub Actions，避免別的 App 冒用同名檢查
  - 不要求分支必須是最新：否則 `master` 每動一次，所有 PR 都要重跑審查，多花錢
- **要等這個 PR 合併後才設定**：若先設定，`master` 上還沒有這些檢查，所有 PR 都會卡住。

### 3.5 本機與文件

- `.githooks/pre-commit`：照抄 gitleaks 掃描。啟用方式是 `git config core.hooksPath .githooks`（每台電腦設定一次）。
- `.github/ISSUE_TEMPLATE/task.md`、`.github/pull_request_template.md`：照抄，截圖路徑改成這個專案的 `screenshots/`。
- `CLAUDE.md`（新增）：寫入「先有 issue 才動工、門檻項目寫進 issue、不准降低檢查標準」三條。
- GitHub 標籤：建立 `needs-approval`、`approved`、`from-plan`。`approved` 只有你能加，全域設定已經禁止我加這個標籤。

### 3.6 現有的 PR #1（stage-0）怎麼辦

- 補開一個 issue「階段 0」，標 `from-plan`（計畫你已經同意過）：
  - 「需要核准的項目」寫上升級檔與刪除講章大綱資料（D1、D4）
  - 「檢查變更」寫上 `sample.test.ts` 刪掉的那一行和原因
- 修改 PR #1 的內文，加上 `Closes #編號`。
- 這個 PR 合併後，PR #1 推一個新 commit，或在 Actions 按 Re-run，就會跑新的檢查。
- 型別檢查（實作時發現）：stage-0 分支也有同類型的 6 個錯誤（比 master 多 1 個）。這個 PR 合併後，我把 `master` 合併進 `stage-0`（merge，不改寫歷史，保留紅燈 commit），再修掉剩下的錯誤，PR #1 的 `test` 才會通過。

### 3.7 不做

- **lint（eslint）**：scholarship-agent 的後端有 ruff。但這個專案沒有任何 lint 設定，要加就得裝 eslint 等好幾個套件，而且會冒出一批風格修正。所以這次只做型別檢查；要加 lint 另外開 issue。
- **`master` 不改名成 `main`。**

---

## 4. 實作順序

1. 這個計畫的 PR 也要遵守新規則：先開 issue「導入檢查流程」，標 `from-plan`，「需要核准的項目」與「檢查變更」照第 1 節填寫。
2. 寫 pr-policy，先寫測試（Gate 2）。
3. 加 `tsconfig.json` 與型別檢查，修掉現有錯誤。
4. 加三個 workflow、範本、`CLAUDE.md`、pre-commit。
5. 建標籤，推送分支，開 PR #2，確認 `test`、`pr-policy` 通過；`claude-review` 要等你設好 secret。
6. 處理 PR #1：補 issue、改內文。
7. 你合併 PR #2 之後，設定分支保護，並驗證直接推送 `master` 會被擋。

估計工時：約 1 個工作天（不含你手動設定的時間）。

---

## 5. 測試對象與檢查清單

### 5.1 pr-policy 規則（`scripts/pr-policy.test.ts`）

- [x] 能從 PR 內文找出 `Closes #7`、`Fixes #7`、`Resolves #7`（大小寫都可以），找不到時回傳 null -> verify: `node --test scripts/pr-policy.test.ts`
- [x] R1：PR 沒有連到 issue 時失敗 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] R2：issue 沒有 `approved` 或 `from-plan` 時失敗，有其中之一時通過 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] R3：改到 `db/` 或 `package-lock.json`，但「需要核准的項目」寫「無」或空白時失敗；有寫時通過 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] R4：新增 `@ts-ignore` 之類的字樣，或改到 workflow 或 `tsconfig.json`，但「檢查變更」沒寫時失敗 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] R4：一般程式碼裡剛好出現 `skip` 這個單字，不會被誤判 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] R5：改到 `public/` 但「## 截圖」沒寫位置時失敗；寫了路徑時通過 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] 全部規則都通過時回傳空清單 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] 從 diff 取出新增行時，不包含 `+++` 檔頭 -> verify: `node --test scripts/pr-policy.test.ts`
- [x] （實作時新增）段落裡範本留下的 `<!-- 說明 -->` 註解不算有寫：R3、R4、R5 都適用 -> verify: `node --test scripts/pr-policy.test.ts`
  ```
  $ node --test --test-reporter=spec scripts/pr-policy.test.ts
  ✔ 從 PR 內文找出 Closes、Fixes、Resolves 連到的 issue 編號，大小寫都可以
  ✔ PR 內文沒有連到 issue 時回傳 null
  ✔ R1：PR 沒有連到 issue 時失敗
  ✔ R2：issue 沒有 approved 或 from-plan 標籤時失敗
  ✔ R2：issue 有 approved 或 from-plan 其中之一就通過
  ✔ R3：改到 db/ 或 package-lock.json，但「需要核准的項目」寫「無」或空白時失敗
  ✔ R3：「需要核准的項目」有寫時通過
  ✔ R3：段落裡範本留下的 <!-- 說明 --> 註解不算有寫
  ✔ R4：新增 @ts-ignore 之類略過檢查的字樣，但「檢查變更」沒寫時失敗
  ✔ R4：改到 workflow 或 tsconfig.json，但「檢查變更」沒寫時失敗
  ✔ R4：「檢查變更」有寫理由時通過
  ✔ R4：一般程式碼裡剛好出現 skip、todo 這些單字，不會被誤判
  ✔ R5：改到 public/ 但「## 截圖」沒寫位置時失敗
  ✔ R5：「## 截圖」寫了檔案路徑或 session 時通過
  ✔ R5：「## 截圖」只剩範本的 <!-- 說明 --> 註解時失敗
  ✔ 全部規則都通過時回傳空清單
  ✔ 從 diff 取出新增的行，不含開頭的 + 與 +++ 檔頭
  ℹ tests 17
  ℹ pass 17
  ℹ fail 0
  ```
- [x] （實作時新增）`main()` 用真的 GitHub 資料跑得通 -> verify: 假事件檔＋PR #1 的檔案清單執行 `node scripts/pr-policy.ts`
  ```
  內文 "Closes #2\n\n說明"                         -> ::error::R5：改到畫面（public/）… exit=1
  內文 "Closes #2\n\n## 截圖\n- 檔案位置：screenshots/stage-0/" -> pr-policy：R1–R5 全部通過 exit=0
  內文 null                                       -> ::error::R1… ::error::R5… exit=1
  ```

### 5.2 型別檢查

- [x] `npm run typecheck` 沒有錯誤 -> verify: `npm run typecheck`
  ```
  第一次跑：5 個錯誤（3 個 TS2365 changes 是 number | bigint、2 個 TS2322 回傳型別），commit 0f920bf 修掉
  $ npm run typecheck
  > tsc
  （沒有輸出，exit 0）
  ```
- [x] 型別檢查真的有在檢查：故意寫錯一個型別時會失敗（驗證完就還原） -> verify: `npm run typecheck`
  ```
  scripts/zz-typo.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.
  故意寫錯時 exit=1；刪掉後 exit=0
  ```

### 5.3 GitHub 上的實際結果

- [x] PR #2 的 `test` 通過 -> verify: `gh pr checks <PR #2>`（實際編號是 PR #3，issue #2 先用掉了 #2）
  ```
  $ gh pr checks 3
  test	pass	14s	https://github.com/JoeDunnoHowToCode/church-manage-sys/actions/runs/48332337842/job/148403943582
  ```
- [x] PR #2 的 `pr-policy` 通過 -> verify: `gh pr checks <PR #2>`
  ```
  pr-policy	pass	11s	https://github.com/JoeDunnoHowToCode/church-manage-sys/actions/runs/48332337837/job/148403933902
  ```
- [x] PR #2 的 `claude-review` 有貼出審查留言（要先設好 secret） -> verify: `gh pr view <PR #2> --comments`
  - 2026-12-09：使用者設定 secret。第 2 次重跑用到第一次貼錯的 key，在「Claude 審查」失敗；換 key 後第 3 次成功
  ```
  $ gh api repos/JoeDunnoHowToCode/church-manage-sys/actions/runs/48332337696 --jq '{conclusion, run_attempt}'
  {"conclusion":"success","run_attempt":3}
  $ gh pr view 3 --json comments -q '.comments[] | .author.login + ": " + .body' | head -1
  github-actions: ## Claude 審查：PASS
  ```
- [x] 標籤已建立 -> verify: `gh label list --repo JoeDunnoHowToCode/church-manage-sys | grep -E 'needs-approval|approved|from-plan'`
  ```
  needs-approval	agent 自己發現的 issue，等使用者核准	#FBCA04
  approved	使用者已核准，agent 可以動工（只有使用者能加）	#0E8A16
  from-plan	來自使用者核准過的計畫	#1D76DB
  ```
- [x] PR #1 連到補開的 issue -> verify: `gh pr view 1 --json body`
  ```
  $ gh pr view 1 --json body -q .body | head -1
  Closes #4
  ```

### 5.4 合併後

- [x] 分支保護生效：直接推送 `master` 被拒 -> verify: `gh api repos/JoeDunnoHowToCode/church-manage-sys/rules/branches/master`
  - 驗證方式改了：Claude 的規則禁止推送 `master`，所以不實際推送，改查 GitHub 對 `master` 實際套用的規則（deletion＝禁止刪除、non_fast_forward＝禁止強制推送、pull_request＝只能透過 PR 合併）
  ```
  deletion
  non_fast_forward
  pull_request
  required_status_checks test,pr-policy,claude-review
  ```
- [x] ruleset 必須通過的檢查是 `test`、`pr-policy`、`claude-review` -> verify: `gh api repos/JoeDunnoHowToCode/church-manage-sys/rulesets/29150909`
  ```
  {"checks":[{"context":"test","integration_id":15368},{"context":"pr-policy","integration_id":15368},{"context":"claude-review","integration_id":15368}],"enforcement":"active","id":29150909,"name":"master 保護（agent 工作流程）"}
  ```
- [x] gitleaks 會擋下含金鑰的 commit：用一個假的權杖測試後還原 -> verify: `git commit` 的輸出
  ```
  （gitleaks 已安裝，提前在本機驗證）
  WRN leaks found: 1
  git log --oneline -1 -> bb3de29 ci: 加入 CI…（假權杖的 commit 沒有產生）
  ```

### 5.5 收尾

- [x] 全部測試通過 -> verify: `npm test`
  ```
  （master，2026-12-10）
  # tests 96
  # pass 96
  # fail 0
  # skipped 0
  # todo 0
  npm run typecheck -> exit 0
  ```
- [x] （實作時新增）`stage-0` 合併 `master` 後型別檢查通過 -> verify: `npm run typecheck && npm test`（在 `stage-0`）
  ```
  合併沒有衝突；剩 1 個錯誤（src/repo.ts removeUntouchedSkeletons），commit 0560022 修掉
  typecheck exit=0
  # tests 141
  # pass 141
  # fail 0
  ```

---

## 6. Claude 自行決定

| 決定 | 原因 |
| --- | --- |
| pr-policy 改用 TypeScript 寫 | 這個專案沒有 Python 測試環境；用 Node 寫，規則測試就能跟著 `npm test` 跑 |
| CI 用 Node 24 | `package.json` 的 `engines` 寫 `>=24`；本機是 22，CI 用 24 才驗證得到宣告的版本 |
| CI 只有一個 job，名稱 `test` | 這個專案沒有前後端之分 |
| 只做型別檢查，不做 lint | 見 3.7 |
| 照抄 scholarship-agent 的 actions SHA | 那邊已經查過、固定好版本，不必重新找 |
| 分支保護等 PR #2 合併後才設定 | 先設定的話，所有 PR 都會卡在不存在的檢查 |
| 用 TypeScript 7.0.2、@types/node 24 | 安裝時的最新版；@types/node 對應 engines 的 Node 24 |
| `typecheck` 指令是 `tsc`，`noEmit` 寫在 tsconfig | 和 `tsc --noEmit` 等效，設定集中在一個地方 |
| 型別錯誤用 `Number(result.changes)` 修 | 沒開 readBigInts 時 changes 一定是 number，明確轉換不改行為 |
| pr-policy 去掉範本的 `<!-- -->` 註解再判斷 | scholarship-agent 原版的漏洞：範本原樣寫「無」也會通過 R3、R4、R5（已用 Python 實測確認） |
| pr-policy 先 commit 一個只有說明的空檔 | 讓第一個紅燈是「缺少函式」，不是「找不到檔案」 |
| CLAUDE.md 不寫 stage-0 才有的東西（migrations、settings.json） | 這個分支從 master 開出，那些還不存在；PR #1 合併後再補 |
| 啟用本機的 `core.hooksPath` | gitleaks 已安裝，讓這個 PR 之後的 commit 都經過掃描 |
