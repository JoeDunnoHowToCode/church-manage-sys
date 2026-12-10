# 教會週報系統

各團契用 LINE（LIFF）填寫每週週報內容，幹事在管理頁審閱、產生並出刊週報。Node 直接執行 TypeScript，資料庫是 SQLite，透過 `@libsql/client` 連線：本機用檔案（`file:bulletin.db`），正式環境用 Turso。

## Agent 工作流程（2026-12-09 起，見 plans/agent-workflow.md）

- **先有 issue 才動工**（範本 `.github/ISSUE_TEMPLATE/task.md`）：
  - 使用者叫你做的：從使用者核准的計畫開 issue，標 `from-plan`
  - 你自己發現的（bug、漏洞、開發者不容易注意到的問題）：開 issue 標 `needs-approval`，在 session 告訴使用者，等使用者加 `approved` 才動工。**不要自己加 `approved`**
- **動工前要問使用者的門檻**，寫進 issue 的「需要核准的項目」：資料庫結構變更、刪除資料或改寫 git 歷史、對真人發出東西（LINE 推播等）、會花錢、新增依賴套件、架構決定（新的全專案規矩）
- **不准降低檢查標準**（測試、型別、CI）。唯一例外：功能改了、舊檢查不適用，要在 issue 的「檢查變更」寫哪個檢查、為什麼
- **PR 流程**：從 `master` 開分支 → TDD → 開 PR（範本 `.github/pull_request_template.md`，內文 `Closes #N`）→ CI（`test`、`pr-policy`）與 `claude-review` 都要通過。**不要 merge**，由使用者 merge
- **改到畫面**（`public/`）：截圖存到 `screenshots/pr-<編號>/`，傳到 session，PR 的「## 截圖」寫檔案路徑和打開的指令

## 常用指令

```bash
npm ci                                 # 照 package-lock.json 安裝
npm test                               # 全部測試
npm run typecheck                      # 型別檢查（只檢查，不輸出檔案）
npm start                              # 啟動伺服器
npm run demo                           # 本機展示版（範例資料）
node scripts/check-turso.ts            # 部署後確認 Turso 上的外鍵檢查有作用（讀 DATABASE_URL、DATABASE_AUTH_TOKEN）
git config core.hooksPath .githooks    # 啟用 commit 前的金鑰掃描（每台電腦一次，需要 gitleaks）
```

## 規則

- 秘密（LINE 權杖、`ADMIN_TOKEN`、`DATABASE_AUTH_TOKEN`、`CRON_SECRET`）只放在 `.env` 或 Vercel 的環境變數，不進 git；範例值寫在 `.env.example`
- 部署在 Vercel，資料庫是 Turso：資料庫存取一律非同步（`await`），交易裡的查詢要走交易物件；結構變更寫成 `db/migrations/NNN-*.sql`，版號記在 `schema_version` 表
