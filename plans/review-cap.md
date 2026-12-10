# Claude 審查：每次 push 自動重審，每個 PR 最多自動審 3 次

狀態：已核准（2026-12-10，「Approve, start」），進行中｜issue #10｜分支 `ci/review-cap`（從 `master` 開）

## 1. 已定案（2026-12-10，你的選擇）

| 問題 | 選擇 |
| --- | --- |
| PR 開好之後又有新 commit，claude-review 怎麼重跑？ | A：每次 push 自動重審 |
| 上限 | 每個 PR 最多檢查三次 |

起因：claude-review 只在 PR 開啟、改成可審查、重新開啟時跑。之後 push 的 commit 上沒有審查結果，`master` 的必要檢查一直顯示 Expected，PR #7、#9 都卡住，要手動切草稿再切回來。

## 2. 範圍

做：

1. 觸發條件加上 `synchronize`（PR 有新 commit 推上來）
2. 新腳本 `scripts/review-budget.ts`：審查前先數這個 PR 已經審過幾次，決定這次要不要呼叫 Claude
3. 到上限時檢查**失敗**（不是通過），並說明原因

不做：

- 改審查內容、模型、`--max-turns`
- 拿掉或放寬必要檢查

## 3. 需要你核准的項目（門檻）

- **門檻 5（花錢）**：每個 PR 的 Claude 審查從「開啟時 1 次」變成「最多 3 次自動」，再加上你手動切草稿觸發的次數
- 驗證這個改動本身要花 1 次額外審查（見 5.2）

## 4. 設計草圖

### 4.1 「三次」怎麼算

- 算的是這個 PR 的 claude-review **跑完的次數**（結果是成功或失敗），**不算**被取消的。連續 push 時舊的那次會被 `cancel-in-progress` 取消，不算進去。
- 開啟 PR 那次算第 1 次。所以開 PR 後最多再自動重審 2 次。
- 被取消的那次在取消前可能已經用掉一些 API 額度，這部分不算進上限，也擋不住。

### 4.2 什麼事件受上限限制

| 事件 | 誰觸發 | 受上限限制？ |
| --- | --- | --- |
| `synchronize`（push 新 commit） | 自動 | 是：已經審過 3 次就不再呼叫 Claude |
| `opened`、`reopened`、`ready_for_review`（切草稿再切回來） | 人 | 否：你手動要求就一定跑 |

到上限之後要再審，你在 PR 頁面按「Convert to draft」再按「Ready for review」。

### 4.3 到上限時怎麼辦

- 檢查**失敗**，錯誤訊息寫：「這個 PR 已自動審查 3 次，不再自動重審。要再審請切草稿再切回可審查。」
- 不能讓它通過：通過等於沒審就能合併，是放寬檢查。
- agent 看到這個失敗就停下來告訴你（跟「三次修不好就停」的規則一致），不自己切草稿。

### 4.4 檔案

- `scripts/review-budget.ts`
  - `shouldReview(action, priorReviews)`：純函式，回傳要不要跑和原因
  - `countPriorReviews(runs, prNumber, currentRunId)`：純函式，從 GitHub 回傳的執行紀錄數出這個 PR 跑完的次數，排除被取消的和目前這次
  - 檔案最後的 `main()`：讀 GitHub 事件、用 `gh api` 取這個分支的 claude-review 執行紀錄，把結果寫到 `GITHUB_OUTPUT`。跟 `scripts/pr-policy.ts` 同樣的寫法：只用 Node 內建模組，不加套件
- `.github/workflows/claude-review.yml`
  - `types` 加上 `synchronize`
  - 加 `actions: read` 權限（讀執行紀錄要用）
  - 審查前加 `setup-node` 和「數次數」這一步；審查那步只在要跑時執行
  - 到上限時，最後一步輸出錯誤並失敗

### 4.5 邊界情況

- 分支改名或同一個分支開了第二個 PR：用 PR 編號過濾，不只看分支
- GitHub API 讀不到執行紀錄：檢查失敗並寫出原因，不當作 0 次（當作 0 次就會一直審下去）

## 5. 測試對象與檢查清單

每一行 RED 時貼失敗輸出，GREEN 時貼通過輸出，才能打勾。

### 5.1 純函式（`scripts/review-budget.test.ts`）

- [x] 開啟 PR（`opened`，之前 0 次）要跑 -> verify: `node --test scripts/review-budget.test.ts`
  ```
  RED：SyntaxError ... does not provide an export named 'shouldReview'
  GREEN：ok 1 - 開啟 PR 時，之前沒審過，要跑
  ```
- [x] push 新 commit、之前審過 2 次，要跑 -> verify: `node --test scripts/review-budget.test.ts`
  ```
  ok 3 - push 新 commit 時，之前審過 2 次，第 3 次要跑
  （第一次就通過；暫時改成 >= LIMIT - 1 時 not ok 3）
  ```
- [x] push 新 commit、之前審過 3 次，不跑，原因寫出上限與怎麼手動重審 -> verify: `node --test scripts/review-budget.test.ts`
  ```
  RED：true !== false
  GREEN：ok 2 - push 新 commit 時，之前已審過 3 次，不跑，原因寫出上限與怎麼手動重審
  ```
- [x] 切草稿再切回來（`ready_for_review`）、之前已經 5 次，照樣要跑 -> verify: `node --test scripts/review-budget.test.ts`
  ```
  RED：false !== true
  GREEN：ok 4 - 切草稿再切回可審查時，之前已審過 5 次，照樣要跑
  ```
- [x] 數次數只算這個 PR、跑完的（成功或失敗），排除被取消的與目前這次 -> verify: `node --test scripts/review-budget.test.ts`
  ```
  RED：SyntaxError ... does not provide an export named 'countPriorReviews'
  GREEN：ok 5 - 數次數只算這個 PR 跑完的（成功或失敗），排除被取消的、別的 PR 和目前這次
  本機用真實紀錄試跑 main()：PR #7（跑完 3 次）→ run=false；PR #9（跑完 2 次）→ run=true
  ```
- [x] 全部測試與型別檢查通過 -> verify: `npm test && npm run typecheck`
  ```
  # pass 147
  # fail 0
  npm run typecheck：tsc 無錯誤
  ```

### 5.2 在 GitHub 上實測（開 PR 之後）

- [x] 開 PR 時審查照常跑（第 1 次） -> verify: `gh run list --workflow claude-review.yml --branch ci/review-cap`
  ```
  執行 48573980633（3fe2277，opened）：
  數審查次數 → opened：之前已審查 0 次
  Claude 審查有跑，結果 FAIL：唯一一項是 5.2 第二條還沒驗證（scope）
  ```
- [x] 再 push 一個 commit，審查自動重跑，「數次數」那步寫出之前 1 次 -> verify: 同上，加上該次執行的紀錄
  ```
  執行 48574234372（b9d6b35，event=pull_request，action=synchronize）：
  數審查次數 → synchronize：之前已審查 1 次
  Claude 審查有跑（第 2 次），結果 FAIL：只指出這一條還沒打勾
  ```

上限那一條（第 4 次不跑）只用 5.1 的單元測試驗證：在 GitHub 上實測要再多花 2 次審查。

## 6. 檢查變更

- `.github/workflows/claude-review.yml` 會修改：多一種觸發時機、到上限時檢查失敗。檢查只有變多、不會變寬鬆；必要檢查照舊。

## 7. Claude 自行決定

| 決定 | 原因 |
| --- | --- |
| 開啟那次算第 1 次 | 「最多檢查三次」最直接的讀法是整個 PR 共 3 次 |
| 手動切草稿不受上限限制 | 那是你親自要求；上限是為了擋住自動重審把錢花掉 |
| 到上限時檢查失敗，不是通過 | 通過等於沒審就能合併，不能放寬檢查 |
| 被取消的不算次數 | 連續 push 時只有最後一次真的審完，算進去會太早到上限 |
| 次數邏輯寫成 TS 腳本，不寫在 YAML 裡 | 跟 `pr-policy` 一樣，才能用 `node --test` 測 |
