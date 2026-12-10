# 搬到 Vercel＋Turso 計畫

狀態：**已核准（2026-12-10，「核准，開工」），進行中**　｜　issue #6　｜　分支 `deploy/vercel-turso`
軌道：一般功能（Gate 1–3）。換資料庫的部分不改變任何行為，由現有測試守住；新行為（版本表、設定存資料庫、排程端點、Vercel 進入點）每項先寫 RED 測試。

---

## 1. 已定案（2026-12-10，你的選擇）

| 項目 | 選擇 | 原因或備註 |
| --- | --- | --- |
| 部署平台 | Vercel Hobby，以你個人名義部署 | 「這算是我的服務」；之後要直接給教會時再討論方案 |
| 資料庫 | Turso（雲端版 SQLite） | 看過與 Firestore、Supabase、Neon 等的取捨後選定 |

以下是同一天回答的需求問題，屬於階段 1，這份計畫**不做**，先記在這裡免得遺失：

| 問題 | 答案 |
| --- | --- |
| 1. 「講章資料」是講題、經文、講員嗎？ | 是 |
| 2. 聖詩、啟應的年度資料格式？人名要不要進來？ | 固定格式的表格；司會、領詩的人名要 |
| 3. 長老、執事、教誼部自己填還是幹事代填？ | 先由幹事代填 |
| 4. 出席、奉獻、代禱和團契內容的截稿時間 | 全部同一時間：週四 23:59 |
| 5. 禮拜程序排在週報哪裡？ | 查網路範例，禮拜程序在前面、消息在它的「報告」裡；實作時再對照紙本 |
| 白話字 | 不留 |
| 試點團契、時程 | 先不訂，系統做完你覺得可以就開始 |

---

## 2. 範圍

**要做（依實作順序）**

1. 換掉資料庫連線：`node:sqlite` → `@libsql/client`，所有查詢改成非同步（`async`/`await`）
2. 升級機制改用版本表記錄版號（Turso 雲端不能寫 `PRAGMA user_version`）
3. 幹事的設定從 `settings.json` 搬進資料庫（Vercel 的檔案是唯讀的）
4. 催稿改成由 Vercel 排程呼叫的網址
5. Vercel 進入點與 `vercel.json`
6. 部署到 Vercel、連上 Turso，實際操作驗證
7. 文件：README、`.env.example`、`CLAUDE.md` 的常用指令

**不做**

- 階段 1 的任何功能（第 1 節的答案）
- LINE Developers 後台的 LIFF 網址改到 Vercel：要你在 LINE 後台操作，部署成功後我給你步驟
- 自訂網域：先用 Vercel 給的 `<專案>.vercel.app`
- 備份排程：階段 2 再做（Turso 免費方案有 1 天的時間點還原）

**估計工時**：約 5–7 個工作天。

---

## 3. 需要你核准的項目（門檻）

| 門檻 | 內容 |
| --- | --- |
| 新增依賴 | `@libsql/client`（0.18.0）。實際安裝時連同它的依賴共加了 12 個套件（計畫原本寫 5 個，只算了直接依賴），其中 `libsql` 是內含原生程式的套件，用來開本機檔案和記憶體資料庫 |
| 資料庫結構變更 | 新增 `schema_version` 表（升級機制用，由 `openDb` 建立，見 4.3）和 `setting` 表（取代 `settings.json`，升級檔 `004-setting.sql`） |
| 架構決定 | 全專案改成非同步存取資料庫；設定改存資料庫；部署目標改成 Vercel |
| 花錢 | 不花錢：Vercel Hobby 與 Turso 免費方案。超過 Turso 免費額度時會直接拒絕寫入，不會自動扣款 |

不涉及：刪除資料或改寫 git 歷史、對真人發送東西（催稿在部署驗證時**不會**真的推播，見 5.6）。

---

## 4. 設計草圖

### 4.1 連線（`src/db.ts`）

- `Db` 型別改成 `@libsql/client` 的 `Client`。
- `openDb(url, migrationsDir)` 改成 `async`，回傳 `Promise<Db>`：
  - 本機：`file:bulletin.db`（預設）、`file:demo.db`
  - 測試：`:memory:`
  - 正式：`libsql://<資料庫>.turso.io`，加上權杖
- 環境變數：`DB_PATH` 改成 `DATABASE_URL`（預設 `file:bulletin.db`），新增 `DATABASE_AUTH_TOKEN`（本機不用填）。
- 每次開啟都送 `PRAGMA foreign_keys = ON`。這在 Turso 雲端有沒有作用，官方文件沒寫清楚，**列為部署驗證項目**（5.6）。如果沒有作用，停下來告訴你，不會靜默放過。

### 4.2 查詢改成非同步

- 寫法對照：
  ```ts
  // 前
  db.prepare('SELECT ... WHERE sunday = ?').get(sunday)
  // 後
  (await db.execute({ sql: 'SELECT ... WHERE sunday = ?', args: [sunday] })).rows[0]
  ```
- `lastInsertRowid` 的型別是 `bigint | undefined`，一律用 `Number()` 轉換（3 處）。
- `rowsAffected` 取代 `changes`。
- 交易：`src/repo.ts:99` 的 `BEGIN/COMMIT/ROLLBACK` 改用 `db.transaction('write')`。
- 牽涉的檔案：`db.ts`、`repo.ts`（40 個查詢）、`render.ts`、`export.ts`、`sample.ts`、`nudge.ts`、`server.ts`、`demo.ts`，以及 5 個測試檔。
- 回傳的資料列是 `Row` 物件。現在程式直接把資料列當一般物件用，要確認欄位取值的方式相同；不同就在 `db.ts` 加一個小轉換函式。

### 4.3 升級機制改用版本表

- 新表 `schema_version(version INTEGER NOT NULL)`，只有一列。
- 開啟時讀版號的順序：
  1. 有 `schema_version` 表 → 用它
  2. 沒有，但已有資料表 → 讀 `PRAGMA user_version`（Turso 可讀不可寫），0 視為第 1 版。這是為了你本機已有的 `bulletin.db`、`demo.db`
  3. 全新資料庫 → 跑 `schema.sql`，記為第 1 版
- 每個升級檔和版號更新包在同一個交易裡，失敗整個退回（跟現在一樣）。
- 既有的錯誤處理全部保留：編號重複或跳號拒絕開啟、資料庫版本比程式新拒絕開啟。
- （實作時修正）`schema_version` 表由 `openDb` 在開啟時建立（`CREATE TABLE IF NOT EXISTS`），不寫成升級檔。原因：如果放在升級檔 004，全新的 Turso 資料庫跑 002、003 時還是得寫 `user_version`，而 Turso 雲端不能寫。改成開啟時就建好，程式從此只寫 `schema_version`，不再寫 `user_version`。設定表的升級檔因此改名 `004-setting.sql`。

### 4.4 設定搬進資料庫

- 升級檔 `004-setting.sql`：`setting(key TEXT PRIMARY KEY, value TEXT NOT NULL)`。
- `loadSettings(db)`、`saveSettings(db, changes)` 改讀寫這張表；預設值仍從 `settings.example.json` 來。
- 值不合法時（例如保留天數不是 0、7、30、90）拋出錯誤，不靜默改用預設值。這延續階段 0「保留期限牽涉刪除，壞掉就停」的原則。
- `SETTINGS_PATH`、`demo-settings.json` 廢除。
- 全庫備份（`dumpJson`）要包含 `setting` 表，這樣備份又回到「一份就完整」。

### 4.5 催稿排程

- 新端點 `GET /api/cron/nudge`：
  - 標頭 `Authorization: Bearer <CRON_SECRET>` 不符，或伺服器沒設定 `CRON_SECRET` → 回 401，什麼都不做
  - 符合 → 補週、推播給未確認的單位，回傳 `{ sent, failed }`
- `vercel.json` 排程：每週四台北時間 10:00（UTC `0 2 * * 4`）。Hobby 方案的實際觸發時間會落在 10:00–10:59 之間。
- `npm run nudge` 保留，給本機手動用。
- 截稿時間改成週四 23:59、催稿提前到週三，屬於階段 1，這次不動。

### 4.6 Vercel 進入點

- `api/index.ts`：`export default` 一個 `(req, res)` 函式，內容是 `createApp(db)`。`db` 在模組層級開一次，同一個執行個體的後續請求共用。
- `vercel.json`：
  - 所有路徑轉到 `/api`（rewrites），沿用 `server.ts` 現有的路由
  - `includeFiles`：`public/**`、`db/**`、`settings.example.json`（程式在執行時要讀這些檔案）
  - `regions: ["hnd1"]`（東京），Turso 資料庫也建在東京附近，縮短每次查詢的往返時間
  - `crons`：見 4.5
- `npm start` 保留，本機照常用。

### 4.7 邊界情況與已知限制

- **時間戳遞增**：`now()` 只保證同一個執行個體內嚴格遞增。Vercel 可能同時開好幾個執行個體，兩邊在同一毫秒寫入的機率極低，影響只是「上次出刊後被改過」可能漏標一筆。記為已知限制，不處理。
- **請求大小**：Vercel 函式的請求上限是 4.5 MB；佔位區塊圖片上限是 4,000,000 bytes，在範圍內。
- **TypeScript**：專案用 `import './x.ts'` 這種寫法，Vercel 的建置能不能直接處理還不確定。**第一個部署驗證項目就是它**；不行的話，改成建置時用 `tsc` 輸出 JS（`rewriteRelativeImportExtensions`），不新增套件。
- **原生套件**：`libsql` 在 Vercel（Linux）上要用對應平台的版本，在第一次部署時一起驗證。
- **冷啟動**：執行個體閒置後重開，第一個請求要先連線並檢查版號，會慢一點。

### 4.8 你要做的事（帳號與金鑰，我不經手）

1. 註冊或登入 Vercel，匯入 GitHub repo `church-manage-sys`
2. 註冊 Turso，建立資料庫（選東京附近的區域），產生權杖
3. 在 Vercel 專案設定填入環境變數：`DATABASE_URL`、`DATABASE_AUTH_TOKEN`、`CRON_SECRET`，以及原本 `.env` 的 LINE 設定與 `ADMIN_TOKEN`（用重新產生過的）

每一步的確切操作，做到時我再給你。權杖不要貼到對話裡。

---

## 5. 測試對象與檢查清單

每一行在 RED 時貼上失敗的輸出，GREEN 時貼上通過的輸出，才能打勾。

### 5.1 換連線（不改行為）

- [x] 換之前：全部測試通過，記錄測試數與名稱 -> verify: `npm test 2>&1 | tail -8 && node --test 2>&1 | grep -c '^ok '`
  ```
  # tests 142
  # pass 142
  # fail 0
  # skipped 0
  142
  ```
- [x] 加入 `@libsql/client`，`package-lock.json` 更新 -> verify: `npm ls @libsql/client`
  ```
  church-bulletin@0.1.0 /Users/joe/Develop/church-manage-sys
  `-- @libsql/client@0.18.0
  ```
  動工前先實測了兩件事：`:memory:` 資料庫在交易結束後資料還在；`PRAGMA foreign_keys = ON` 在本機有作用，交易之後也還有作用。
- [x] 全部改成非同步後，測試數與名稱跟換之前完全相同、全部通過 -> verify: `npm test 2>&1 | tail -8 && node --test 2>&1 | grep '^ok ' | sort | diff - <before-list>`
  ```
  # tests 142
  # pass 142
  # fail 0
  # cancelled 0
  # skipped 0
  # todo 0
  NAMES IDENTICAL (142)
  ```
  測試檔的改動另外用腳本比對：`server.test.ts`、`nudge.test.ts` 去掉 `await`、`async`、括號後跟原本完全相同；`repo.test.ts`、`sample.test.ts`、`db.test.ts` 另外有第 6 節列的直接查詢改寫與 `throws` 改 `rejects`，斷言的預期值沒有改。
- [x] 型別檢查通過 -> verify: `npm run typecheck`
  ```
  TYPECHECK OK（tsc 無輸出）
  ```
- [x] 程式裡不再使用 `node:sqlite` -> verify: `grep -rn "node:sqlite" src scripts`（應無輸出）
  ```
  grep exit 1（無輸出）
  ```

### 5.2 升級機制改用版本表

- [x] 全新資料庫跑完所有升級檔後，`schema_version` 的版號等於最新編號 -> verify: `node --test src/db.test.ts`
  ```
  RED：no such table: schema_version
  GREEN：ok 1 - 全新資料庫會跑完所有升級檔，版本號等於最新的編號
  # pass 8
  # fail 0
  ```
- [x] 只有 `user_version`（例如 3）的舊資料庫，從下一號開始升級，資料保留 -> verify: `node --test src/db.test.ts`
  ```
  ok 3 - 只有 user_version 的舊庫從下一號接著升級，舊的升級檔不重跑，資料保留
  （第一次就通過；暫時把接續的版號固定成 1 時失敗：升級檔 002-add-note.sql 執行失敗，已退回）
  ```
- [x] 升級失敗時整個檔案退回，`schema_version` 不變 -> verify: `node --test src/db.test.ts`
  ```
  ok 4 - 升級檔執行失敗時整個檔案退回，版本號不變
  ```
- [x] `schema_version` 比程式知道的還新時拒絕開啟 -> verify: `node --test src/db.test.ts`
  ```
  ok 5 - 資料庫版本比程式知道的還新時拒絕開啟
  ```

### 5.3 設定存資料庫

- [x] 沒存過設定時，讀到 `settings.example.json` 的預設值 -> verify: `node --test src/settings.test.ts`
  ```
  ok 2 - 沒存過設定時，讀到 settings.example.json 的預設值
  （第一次就通過：上一步 GREEN 已先載入預設值）
  ```
- [x] 存了保留天數之後，重新開啟資料庫讀得到同一個值 -> verify: `node --test src/settings.test.ts`
  ```
  RED：The "newPath" argument must be of type string ... Received an instance of Sqlite3Client
  GREEN：ok 1 - 存了保留天數之後，重新開啟資料庫讀得到同一個值
  ```
- [x] 資料庫裡的值不合法時拋出錯誤，不改用預設值 -> verify: `node --test src/settings.test.ts`
  ```
  RED：Missing expected rejection.
  GREEN：ok 3 - 資料庫裡的保留天數不合法時拋出錯誤，不改用預設值
  ```
- [x] 後台改保留期限的端點寫進資料庫，不再產生 `settings.json` -> verify: `node --test src/server.test.ts`
  ```
  RED：Expected values to be strictly equal
  GREEN：ok 41 - 快照保留期限只接受 0、90、30、7 天，設定會存進資料庫
  ```
- [x] 全庫備份包含 `setting` 表 -> verify: `node --test src/repo.test.ts`
  ```
  RED：+ undefined（備份裡沒有 setting）
  GREEN：ok 34 - 全庫備份包含幹事的設定
  ```

### 5.4 催稿排程端點

- [x] 沒帶或帶錯 `Authorization` 時回 401，不推播 -> verify: `node --test src/server.test.ts`
  ```
  RED：404 !== 401
  GREEN：ok 43 - 排程催稿沒帶或帶錯權杖時回 401，不推播
  ```
- [x] 伺服器沒設定 `CRON_SECRET` 時，任何請求都回 401 -> verify: `node --test src/server.test.ts`
  ```
  ok 44 - 伺服器沒設定 CRON_SECRET 時，排程催稿一律回 401
  （第一次就通過。限制：HTTP 會去掉標頭結尾空白，「Bearer 」送不到伺服器，
  所以這條測試分辨不出 requireCron 裡的 !secret 判斷在不在；它記錄的是「沒設定就一律 401」這個行為）
  ```
- [x] 帶對的權杖時，只推給未確認的單位，回傳送出與失敗數 -> verify: `node --test src/server.test.ts`
  ```
  RED：Expected values to be strictly deep-equal（回應沒有 sent/failed）
  GREEN：ok 45 - 排程催稿帶對權杖時只推給未確認的單位，回傳送出與失敗數
  ```

### 5.5 Vercel 進入點

- [x] `api/index.ts` 匯出的函式能處理請求（例如 `GET /` 回導向 `/liff`） -> verify: `node --test api/index.test.ts`
  ```
  RED：501 !== 302
  GREEN：ok 1 - 進入點用 server.ts 的路由處理請求：首頁導向 LIFF 入口
  ```
- [x] `vercel.json` 的排程時間是週四台北 10:00（UTC `0 2 * * 4`），而且 includeFiles 涵蓋 `public`、`db`、`settings.example.json` -> verify: `node --test api/index.test.ts`
  ```
  RED：+ undefined
  GREEN：ok 2 - vercel.json：所有路徑轉給進入點、執行時要讀的檔案打包進去、催稿排程在週四台北 10:00
  ```

### 5.6 部署驗證（Vercel 預覽網址＋你的 Turso 資料庫）

- [x] 建置成功，`.ts` 的 import 與 `libsql` 原生套件都能運作 -> verify: Vercel 部署紀錄＋`curl -sI https://<預覽網址>/liff`
  ```
  第一次（9b52fab）：建置成功但全部 500 FUNCTION_INVOCATION_FAILED
    Invalid export found in module "/var/task/src/server.mjs". The default export must be a function or server.
    建置紀錄：Build complete — Using src/server.ts as the root entrypoint.（Framework Preset 被判斷成 Node）
  修正（640d878，vercel.json 加 "framework": null）後，用已登入 Vercel 的內建瀏覽器 fetch 預覽網址：
  /                         200（導向 /liff）
  /liff                     200，頁面載入後 liff.init 導到 access.line.me 的 LINE 登入（LIFF_ID 有讀到）
  /api/admin/overview       401 {"error":"權杖不正確"}（沒帶權杖）
  .ts 的 import 與 @libsql/client 在 Vercel 上都能運作；curl 會被 Vercel 的預覽保護轉去 vercel.com/sso-api，所以改用瀏覽器
  ```
- [x] 第一次開啟時在 Turso 上建好所有資料表，`schema_version` 等於最新編號 -> verify: `turso db shell <資料庫> "SELECT version FROM schema_version"`
  ```
  schema_version 4
  tables bulletin_snapshot confirmation item member placeholder rule schema_version setting unit week
  member rows 0
  （2026-12-10 在本機用 node --env-file=.env.turso 第一次連上時建立，不是 Vercel 第一次開啟時；
   走的是同一個 openDb。查詢用 @libsql/client 直接讀，不是 turso db shell）
  ```
- [x] Turso 上外鍵檢查有作用：寫入不存在的單位會被拒絕 -> verify: `node scripts/check-turso.ts`（讀環境變數連線，只在一個交易裡試寫後退回）
  ```
  $ node --env-file=.env.turso scripts/check-turso.ts
  外鍵檢查有作用：違反外鍵的資料被擋下
  exit 0
  Turso 回的錯誤：SQLITE_CONSTRAINT: FOREIGN KEY constraint failed；試寫後 member 仍是 0 筆
  ```
  腳本本身已用測試確認判斷正確（部署前）：
  ```
  ok 1 - 外鍵檢查有作用時回傳 true，試寫的資料退回不留下
  ok 2 - 外鍵檢查關掉時回傳 false，試寫的資料一樣退回
  ```
  實際對 Turso 執行要等你建好資料庫。
- [x] 幹事後台能登入、看到本週狀態 -> verify: 瀏覽器操作截圖，存 `screenshots/pr-<編號>/`
  ```
  使用者自己在內建瀏覽器開 /admin?token=…（正式權杖不經 Claude），頁面顯示：
  第 50 週　待降節第三主日．普世聖經紀念主日；截稿 2026-12-11 18:00（台灣時間）　狀態：開放中
  Turso：weeks 13 2026-12-13 2027-03-07；members 0
  截圖：screenshots/pr-7/01-preview-admin.jpg
  ```
- [x] 排程端點帶錯權杖回 401；帶對權杖時，資料庫裡沒有綁定成員，所以送出 0 則（**不會推播給任何人**） -> verify: `curl -s -H "Authorization: Bearer <錯的>" https://<預覽網址>/api/cron/nudge -o /dev/null -w '%{http_code}'`
  ```
  /api/cron/nudge（沒帶權杖）              401 {"error":"權杖不正確"}
  /api/cron/nudge（Bearer wrong-secret）   401 {"error":"權杖不正確"}
  回應是程式的 JSON，不是 Vercel 的登入頁，所以是我們的 requireCron 擋下的。
  帶對權杖這半項沒有在部署上做：正確的 CRON_SECRET 不經 Claude，而 Vercel 排程只在正式環境跑。
  合併後可在 Vercel 的 Settings → Cron Jobs 按 Run 驗證；資料庫 members 0，會送出 0 則。
  ```

### 5.7 收尾

- [x] README、`.env.example`、`CLAUDE.md` 改成 `DATABASE_URL`、`DATABASE_AUTH_TOKEN`、`CRON_SECRET`，拿掉 `DB_PATH`、`SETTINGS_PATH`、`settings.json` 的說明，加上部署步驟 -> verify: `grep -rn "DB_PATH\|SETTINGS_PATH\|settings.json" README.md .env.example CLAUDE.md src`（應無輸出）
  ```
  src/settings.test.ts:9:// 設定存在資料庫的 setting 表：Vercel 上的檔案是唯讀的，寫不了 settings.json。
  （只剩這一行：說明為什麼改存資料庫的註解，不是設定說明）
  ```
- [x] 全部測試通過 -> verify: `npm test`
  ```
  # pass 149
  # fail 0
  # skipped 0
  ```
- [x] 型別檢查通過 -> verify: `npm run typecheck`
  ```
  > tsc
  typecheck exit 0
  ```

---

## 6. 檢查變更（依規則要先寫明）

- **現有測試會被修改**：`Db` 的方法變成非同步，5 個測試檔裡的呼叫要加上 `await`，測試函式改成 `async`。**只做這種機械式修改，斷言的預期值一個都不改**；5.1 用「測試名稱清單完全相同」證明沒有少測。實作時另外有兩種同樣是機械式的改動：
  - 測試裡直接下 SQL 的地方（`db.prepare(...).get()`、`db.exec(...)`）改用 `db.ts` 的 `get`、`all`、`run` 或 `executeMultiple`，SQL 本身不變
  - `assert.throws(() => openDb(...))` 改成 `await assert.rejects(openDb(...))`：`openDb` 變成非同步，錯誤改成以被拒絕的 Promise 回報，`throws` 接不到
- **設定相關的 6 個測試要改寫**，因為功能改了（設定不再存在檔案裡），舊的檢查不再適用：
  - `src/settings.test.ts` 的 5 個：沒有檔案用預設值、檔案值優先、缺欄位補預設、檔案不是合法 JSON 拋錯、不認得的欄位原樣保留
  - `src/server.test.ts:471`「設定會寫進 settings.json」
  - 對應的新測試見 5.3：預設值、存了讀得到、值不合法拋錯（取代「JSON 壞掉拋錯」，同樣不靜默改用預設值）、端點寫進資料庫。「不認得的欄位原樣保留」是檔案合併才有的問題，改成一個設定一列之後不會發生，所以不再測。
- **`src/db.test.ts` 讀版號的方式**：功能改了（版號改存 `schema_version` 表，不再寫 `user_version`），測試裡讀版號的小幫手 `userVersion()` 改成讀 `schema_version` 表。「版本號為 0 的舊資料庫」那條測試，建好資料庫後要多刪掉 `schema_version` 表，才像真正還沒有這張表的舊庫。每條測試的預期版號不變。
- `tsconfig.json` 的 `include` 會加上 `api`，讓新的進入點也做型別檢查。這是擴大檢查範圍，不是放寬。

---

## 7. Claude 自行決定

| 決定 | 原因 |
| --- | --- |
| 先搬平台，再做階段 1 | 不然階段 1 新寫的程式，換資料庫時還要再全部改成非同步一次 |
| 整個應用程式包成一個 Vercel 函式，所有路徑轉給它 | `server.ts` 已經有完整的路由，拆成很多個函式只會重複 |
| 函式和資料庫都放東京附近 | Vercel 沒有台灣區域；東京到台灣約 30–40 毫秒，每次查詢都要往返，兩者要放在一起 |
| 設定改存資料庫，廢除 `settings.json` | Vercel 的檔案是唯讀的；而且備份又回到「一份就完整」 |
| 版號改存 `schema_version` 表，舊庫讀 `user_version` 接續 | Turso 雲端不能寫 `user_version`；你本機已有的資料庫不必重建 |
| 環境變數改名 `DATABASE_URL` | 現在不只是檔案路徑，也可能是 `libsql://` 網址 |
| 催稿排程定在週四台北 10:00 | 截稿是週五 18:00，留一天半給團契回覆；階段 1 會改 |
| `vercel.json` 設 `"framework": null` | 第一次預覽部署全部 500：Vercel 自動判斷成「Node」框架，拿 `src/server.ts` 當入口（`Invalid export found in module "/var/task/src/server.mjs"`）。設成 null（Other）後改照 `api/` 建函式 |
| `LINE_CHANNEL_ACCESS_TOKEN` 只放 Production 環境 | 預覽版拿不到推播權杖，程式有錯也不會推給真人 |
| 部署驗證不推播給任何人 | 預覽環境的資料庫沒有綁定成員，對真人發送是門檻項目 |
