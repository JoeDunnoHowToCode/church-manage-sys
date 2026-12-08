# 階段 0 計畫：不必等任何人回覆的修正

狀態：**階段 0 已完成（2026-12-09），在 `stage-0` 分支，等你審閱。**
建立日期：2026-12-08　｜　依據：`HANDOFF.md` 第 6 節「階段 0」，並逐項對照程式碼核實過。
軌道：一般功能（Gate 1–3）。其中的小錯誤屬於錯誤修正，每一項都要先寫出能重現問題的測試（RED）。

---

## 1. 核對交接文件時的發現

| # | 交接文件的說法 | 實際狀況 | 對計畫的影響 |
| --- | --- | --- | --- |
| 1 | 停用單位、成員、規則要改資料表 | `unit`、`member`、`rule` 三張表**已經有** `active` 欄位（`db/schema.sql`），只是沒有任何函式或畫面去改它 | 不需要改資料表，只要補函式、端點、畫面 |
| 2 | 後台要補「補週與骨架」按鈕 | 後台每次載入都會呼叫 `refreshWindow`（`src/server.ts:300`），按鈕做的事情已經自動完成 | 不加這個按鈕，改成修正 README 的初次設定步驟 |
| 3 | 需要 migration 機制才能改表 | 目前**沒有任何正式資料庫**：`.gitignore` 排除 `*.db`，本機只有 `demo.db`，它每次執行 `npm run demo` 都會刪掉重建；試點還沒開始 | 「先不做 migration」成為可行選項，見 D1 |
| 4 | 截稿時間改成設定值 | 階段 1 會依內容類別分別截稿（出席、奉獻、代禱改週四晚），要等 Haw 回答第 4 題才知道團契內容的截稿時間變不變 | 移到階段 1，跟分類截稿一起設計，見第 6 節 |
| 5 | 時區錯誤 | 屬實：`currentSunday` 用 `getUTCDay()`（`src/week.ts:30`），台灣時間週一 00:00–08:00 會算成前一天的主日 | 照做 |
| 6 | 小錯誤共 6 項 | 逐項看過程式碼，6 項都屬實，位置見第 4 節第 3 項 | 照做 |
| 7 | 依 Gate 3 要推分支、開 PR | repo **沒有設定 remote**，GitHub repo 還沒建立 | 階段 0 的 commit 先留在本機分支，PR 要等 GitHub repo 建好 |

---

## 2. 待你選擇（定案後記錄在這裡）

四題都已在對話裡逐題說明並選定。

### D1：資料表的改動要用什麼方式套用到既有資料庫？

- 背景：拿掉講章大綱要改 `placeholder` 表的 CHECK 條件，出刊快照（D2-A）要新增資料表。`src/db.ts` 現在只在資料庫是空的時候跑一次 `schema.sql`，之後再改 schema，舊的資料庫檔案不會跟著變。
- 選項：
  - **A**：用 `PRAGMA user_version` 記錄版本號，升級步驟寫成 TypeScript 函式（`src/migrations.ts`）
  - **B**：同樣用 `user_version`，但升級步驟寫成編號的 SQL 檔（`db/migrations/002-*.sql`）
  - **C**：先不做。上線前直接改 `schema.sql`，階段 2 上線前再補升級機制
- 你的選擇：**B（2026-12-08）**。升級步驟寫成 SQL 檔。選 B 也代表同意升級時刪除既有資料庫裡的講章大綱（`block = 'sermon'`）資料列。

### D2：出刊快照存在哪裡？

- 背景：週報是即時從資料排出來的。已出刊的那一週如果團契又改了跨週消息，重新打開就不是當初印出來的版本。
- 選項：
  - **A**：存排好的 HTML，放在資料庫的新表 `bulletin_snapshot`
  - **B**：存排好的 HTML，放在磁碟的 `snapshots/` 資料夾
  - **C**：只存當時的資料（JSON），要看時再用目前的排版程式重排
- 你的選擇：**A（2026-12-08）**。存整頁 HTML。B 不考慮，因為備份要顧兩個地方，不好維護。
- 追加需求（2026-12-08）：幹事可以在後台設定快照保留多久（永不刪除、90 天、30 天、7 天），讓教會自己管理容量。設計見 4.8。
- 設定存放位置（2026-12-08，屬於專案規則）：**`settings.json`**。幹事能在網頁上改的設定，以後都放這裡。
  - `settings.json` 不進 git，避免發新版本時蓋掉幹事改過的值。
  - repo 附一份 `settings.example.json`，裡面是預設值，跟 `.env.example` 同樣的做法。
  - 機密仍然放在 `.env`。
  - 代價：備份要包含資料庫和 `settings.json` 兩個檔案。README 和階段 2 的備份腳本都要寫明。

### D3：幹事後台的登入方式

- 背景：`ADMIN_TOKEN` 現在直接寫在網址裡（`/admin?token=...`），會留在瀏覽紀錄和伺服器 log；比對時用的是 `!==`，不是固定時間比對。
- 選項：
  - **A**：登入後發一個有簽章的 cookie，伺服器不記錄登入狀態
  - **B**：登入後發 cookie，並在資料庫新增 `session` 表記錄每一次登入
  - **C**：不用 cookie。權杖只存在瀏覽器分頁裡（sessionStorage），列印與匯出改成用程式帶權杖下載
- 你的選擇：**維持現狀（2026-12-08）**。原本選 B，後來決定階段 0 先讓系統跑通，不做登入改善；後台繼續用 `/admin?token=...`。登入改善列入「之後再做」。
- 已知風險：密碼會出現在網址、瀏覽紀錄與主機 log 裡；比對不是固定時間比對。上線前要再評估一次。

### D4：停用一條重複規則後，它已經產生的未來空白場次怎麼處理？

- 背景：規則會先在未來 13 週產生空白場次。停用規則只會讓它不再產生新的場次，已經產生的空白場次還是會印在週報上（只印日期與單位名稱）。
- 選項：
  - **A**：停用時一併刪掉「還沒截稿、也還沒有人填過內容」的場次
  - **B**：資料保留，但排版與填寫頁都不顯示「已停用規則的空白場次」
  - **C**：都不動，由幹事逐週在主題寫「本週暫停」
- 你的選擇：**A（2026-12-08）**。停用時刪除還沒截稿、也沒有人動過的空白場次。選 A 即同意這項資料刪除。

---

## 3. 範圍

**要做（8 項，依實作順序）**

1. 資料表升級機制（依 D1）
2. 時區錯誤
3. 6 個小錯誤
4. `GET /` 改成導向 `/liff`
5. 拿掉講章大綱，兩份佔位區塊清單合併成一份
6. 後台加上「修改節期」的畫面
7. 停用單位、成員、重複規則（依 D4）
8. 出刊快照（依 D2），以及幹事可以設定的快照保留期限

**不做**

- 截稿時間改成設定值：移到階段 1（見第 1 節第 4 項）
- 「補週與骨架」按鈕：不需要（見第 1 節第 2 項）
- 後台登入改善：D3 決定維持現狀，之後再做
- 跟 Haw 回覆有關的任何東西：禮拜程序匯入、分類截稿、長老與執事的登記
- 推上 GitHub、改寫 commit 作者：屬於另一項任務，而且會改寫 git 歷史，要另外問你

**估計工時**：約 5–6.5 個工作天。

---

## 4. 設計草圖

### 4.1 資料表升級機制（D1）

採用 D1-B：

- `schema.sql` 凍結為第 1 版。之後所有改動都寫成 `db/migrations/NNN-說明.sql`，從 `002` 開始編號。
- `src/db.ts` 加一小段執行程式：
  1. 讀取 `db/migrations/` 資料夾
  2. 依檔名排序
  3. 依序執行編號大於 `user_version` 的檔案
  4. 每跑完一個檔案，就把 `user_version` 設成該檔的編號
- 新建的資料庫也是先跑 `schema.sql`，再依序跑完所有升級檔。這樣只有一條路徑，不會出現「新庫」和「舊庫」兩種結構。
- 已經有資料表、但 `user_version = 0` 的資料庫視為第 1 版。
- 每個檔案包在一個交易（transaction）裡：失敗就整個檔案退回，版本號不變。
- SQLite 不能修改 CHECK 條件，所以要改 CHECK 時，用「建新表 → 搬資料 → 刪舊表 → 改名」的做法。
- （實作時修正）原本打算在升級時暫時關閉 `foreign_keys`。但階段 0 唯一要重建的 `placeholder` 表，沒有其他表參照它，直接刪除重建不會違反外鍵，所以不做這段。等真的需要重建被參照的表時再加。
- 第一個升級檔：`002-remove-sermon.sql`。
- 邊界情況：
  - 升級到一半失敗
  - 檔名編號重複或跳號（拒絕啟動）
  - 資料庫版本比程式知道的還新（拒絕啟動，並顯示錯誤訊息）

### 4.2 時區錯誤

- （實作時改成更簡單的做法）直接在 `currentSunday` 裡先換算成台灣日期。UTC 正午的日期值換算後不變，所以伺服器、催稿、展示版和 `rollingWindow` 都一次修好，不必逐一修改呼叫端。
- `repo.ts` 已經有 `taipeiNow`（字串格式），共用同一個 +8 小時常數，不要寫兩份。
- 邊界情況：台灣週一 07:59（UTC 週日 23:59）應該是**下一個**主日；台灣週日 00:30（UTC 週六）應該是**當天**。

### 4.3 六個小錯誤

| 錯誤 | 位置 | 修正後的行為 |
| --- | --- | --- |
| 確認不存在的週會回 500 | `server.ts:281` `POST /api/confirm` | 回 400「找不到這一週」 |
| 標記出刊、修改節期碰到不存在的週，什麼都不做卻回成功 | `repo.ts:321`、`repo.ts:524` | 回傳錯誤，端點回 404 |
| 成員角色沒驗證，亂填會在資料庫層爆掉，回 500 | `server.ts:339` | 回 400「角色不正確」 |
| 更新既有成員時，回傳的 id 不是那位成員的 | `repo.ts:357`（upsert 走更新路徑時，`lastInsertRowid` 不會變） | 改用 `RETURNING id` 取得正確的 id |
| 刪別的單位的項目，錯誤訊息卻說「規則產生的場次不能刪除」 | `server.ts:271` | 分開判斷：不是自己單位的項目回 403「只能刪除自己團契的內容」；規則產生的場次維持原本的訊息 |
| `verified` 快取從不清理 | `line.ts:13` | 每次寫入快取時，順手清掉已過期的項目 |

### 4.4 `GET /`

- `GET /` 回 302 導向 `/liff`；`GET /liff/plan` 照舊。

### 4.5 拿掉講章大綱

- 只保留一份佔位區塊清單 `PLACEHOLDERS`（帶標題）。（實作時修正）清單放在 `repo.ts`，不放 `render.ts`：`render.ts` 已經引用 `repo.ts`，反過來會變成循環引用。
- 清單移除 `sermon`；`sample.ts` 移除 `setPlaceholder('sermon')`；`schema.sql` 的註解與 CHECK 依 D1 處理；README 有三處提到講章大綱，一併修改。
- 改動舊測試（2026-12-09 經你同意）：刪除 `src/sample.test.ts` 檢查「範例講題」的那一行。它檢查的是範例資料裡的講章大綱，功能拿掉後已不適用；同一條測試的其他檢查保留。
- 依 D1 選 A 或 B 時，升級步驟會刪掉既有資料庫裡 `block = 'sermon'` 的資料列。目前只有展示用資料，但這仍然是刪除資料，你選 D1 時就一併確認。

### 4.6 修改節期的畫面

- 後台「本週狀態」區塊加一個文字框和一個按鈕，呼叫已經存在的 `POST /api/admin/occasion`。
- 送出空字串時，清掉幹事自訂的節期，恢復自動推算的結果。端點目前沒有這個功能，要補。

### 4.7 停用單位、成員、規則（D4）

- 新增 `deactivateUnit`、`deactivateMember`、`deactivateRule`、`listRules`。
- 端點：`POST /api/admin/unit/deactivate`、`POST /api/admin/member/deactivate`、`POST /api/admin/rule/deactivate`、`GET /api/admin/rules`。（實作時修正）不另外寫 `listRules`，`GET /api/admin/rules` 直接使用既有的 `activeRules`。
- 停用單位時，該單位的規則一律不再產生場次：`activeRules` 改成同時要求所屬單位仍在使用中。單位底下的成員維持原狀，因為停用的單位已經不會出現在催稿名單裡。
- 採用 D4-A：停用規則時，在同一個交易裡刪除符合以下**全部**條件的場次：
  - 由這條規則產生（`rule_id` 相符）
  - 所在的週還沒鎖定，也還沒過截稿時間（沿用 `isLocked`）
  - 從來沒有人動過（`updated_via = 'system'`）：只要團契或幹事改過任何欄位，包括只改時間或地點，就保留
- 停用單位時，對該單位底下的每一條規則做同樣的清理。
- 端點回傳刪除了幾筆，後台顯示「已移除 N 筆未來的空白場次」。
- 後台：單位、成員、規則三個列表各加一個「停用」按鈕；規則目前根本沒有列表，要補上。
- 不做「重新啟用」按鈕：要恢復就重新新增。（實作時修正）成員與單位原本有唯一限制，重新新增會被擋住或維持停用，所以改成同一個 LINE 代碼或單位名稱再新增一次，就恢復使用。

### 4.8 出刊快照（D2）

- 按「標記已出刊」時，把當下排好的週報存起來。重複標記就覆蓋，只保留最後一次印出的版本。
- `GET /bulletin/:sunday` 照舊顯示即時排版；新增 `GET /bulletin/:sunday/printed` 顯示快照，沒有快照時回 404。
- 後台在已出刊的週，多顯示一個「看已出刊版本」按鈕。
- 採用 D2-A：升級檔 `003-bulletin-snapshot.sql` 新增 `bulletin_snapshot(sunday TEXT PRIMARY KEY, html TEXT NOT NULL, generated_at TEXT NOT NULL)`。
- `dump.json` 不包含快照，因為它可能很大（每份週報裡的貼圖都會跟著進來）。

**快照保留期限（追加需求）**

- 設定存在 `settings.json`，由新模組 `src/settings.ts` 負責讀寫：
  - `settings.example.json`（進 git）：`{ "snapshotRetentionDays": 0 }`。
  - `settings.json`（加進 `.gitignore`）：位置由環境變數 `SETTINGS_PATH` 決定，預設是專案根目錄，跟 `DB_PATH` 同樣的做法。
  - 讀取：`settings.json` 存在就讀它，缺的欄位用範例檔的預設值補上；不存在就完全使用預設值。
  - 寫入：先寫到暫存檔再改名，避免寫到一半當機留下壞掉的檔案。檔案裡不認得的欄位原樣保留。
  - `settings.json` 不是合法的 JSON 時，拒絕啟動並顯示錯誤訊息，不偷偷改用預設值。
- `snapshotRetentionDays` 只能是 `0`（永不刪除）、`90`、`30`、`7`。預設 `0`，也就是不設定時不會刪除任何快照。
- 後台「本週狀態」旁加一個下拉選單；端點 `POST /api/admin/setting/snapshot-retention`，值不在上述四種之內就回 400。
- 什麼時候刪：
  - 刪除時機：幹事每次載入後台時，跟補週、補骨架一起做，不另外開排程。
  - 刪除對象：主日日期早於「今天減 N 天」的快照。
- 刪掉的只有快照。週報的資料還在，即時版的 `/bulletin/日期` 照樣能打開，只是可能已經不是當初印出的樣子。後台的下拉選單旁要寫明這一點。


---

## 5. 測試對象與檢查清單

每一行在 RED 時貼上失敗的輸出，GREEN 時貼上通過的輸出，才能打勾。全部完成後跑 `npm test`。

### 5.1 升級機制（D1-B）

- [x] 升級檔的編號重複或跳號時拒絕開啟 -> verify: `node --test src/db.test.ts`

- [x] 全新資料庫會跑到最新版本，`user_version` 等於最新版號 -> verify: `node --test src/db.test.ts`
- [x] 有資料表但 `user_version = 0` 的資料庫視為第 1 版，從第 2 版開始升級，既有資料保留 -> verify: `node --test src/db.test.ts`
- [x] 某一步升級失敗時整步退回，版本號不變 -> verify: `node --test src/db.test.ts`
- [x] 資料庫版本比程式知道的還新時，拒絕開啟並顯示錯誤訊息 -> verify: `node --test src/db.test.ts`
  ```
  ok 1 - 全新資料庫會跑完所有升級檔，版本號等於最新的編號
  ok 2 - 已有資料表但版本號為 0 的舊資料庫視為第 1 版，從 002 開始升級且資料保留
  ok 3 - 升級檔執行失敗時整個檔案退回，版本號不變
  ok 4 - 資料庫版本比程式知道的還新時拒絕開啟
  ok 5 - 升級檔編號重複時拒絕開啟
  ok 6 - 升級檔編號跳號時拒絕開啟
  # pass 6
  # fail 0
  ```
  第 2 條第一次執行就通過（前一個 GREEN 已涵蓋），commit 訊息有註明。

### 5.2 時區

- [x] 台灣週一 07:59 的編製中主日是下一個主日 -> verify: `node --test src/week.test.ts`
- [x] 台灣週日 00:30 的編製中主日是當天 -> verify: `node --test src/week.test.ts`
- [x] 伺服器在台灣週一凌晨回傳的 `currentSunday` 是下一個主日 -> verify: `node --test src/server.test.ts`
  ```
  ok 24 - 台灣週一清晨開啟頁面時，編製中的主日是下一個主日
  ok 34 - 台灣時間週一 07:59 的編製中主日是下一個主日
  ok 35 - 台灣時間週日 00:30 的編製中主日是當天
  # pass 35
  # fail 0
  ```
  （`node --test src/week.test.ts src/server.test.ts`）週日 00:30 那條修正前後都通過，屬於固定行為的測試。

### 5.3 小錯誤

- [x] 確認不存在的週回 400，不是 500 -> verify: `node --test src/server.test.ts`
- [x] 標記出刊不存在的週回 404 -> verify: `node --test src/server.test.ts`
- [x] 修改不存在的週的節期回 404 -> verify: `node --test src/server.test.ts`
- [x] 不正確的成員角色回 400 -> verify: `node --test src/server.test.ts`
- [x] 更新既有成員時，回傳的是那位成員的 id -> verify: `node --test src/repo.test.ts`
- [x] 團契刪除別的單位的項目時，錯誤訊息是「只能刪除自己團契的內容」 -> verify: `node --test src/server.test.ts`
- [x] LINE 驗證快取寫入時會清掉已過期的項目 -> verify: `node --test src/line.test.ts`
  ```
  （node --test src/server.test.ts src/repo.test.ts src/line.test.ts）
  ok 1 - 寫入驗證快取時，會清掉已過期的項目
  ok 23 - 更新既有成員時回傳的是那位成員的 id
  ok 48 - 確認不存在的週回 400，不是 500
  ok 49 - 標記出刊不存在的週回 404
  ok 50 - 修改不存在的週的節期回 404
  ok 51 - 成員角色不正確時回 400
  ok 52 - 團契刪除別的單位的項目時，錯誤訊息是只能刪自己的
  # pass 53
  # fail 0
  ```

### 5.4 首頁導向

- [x] `GET /` 回 302，導向 `/liff` -> verify: `node --test src/server.test.ts`
  ```
  ok 53 - 首頁導向 LIFF 入口
  ```

### 5.5 講章大綱

- [x] 寫入 `sermon` 區塊時回「沒有這個區塊」 -> verify: `node --test src/repo.test.ts`
  ```
  ok 23 - 講章大綱已不是佔位區塊
  ```
- [x] 印出的週報不含「講章大綱」 -> verify: `node --test src/server.test.ts`
- [x] 後台拿到的佔位區塊清單只有三個 -> verify: `node --test src/server.test.ts`
  ```
  ok 31 - 印出的週報與後台的佔位區塊都不含講章大綱
  ```
  在 GREEN 之後才寫，屬於固定行為的測試。
- [x] （D1 選 A 或 B）升級時刪掉既有的 `sermon` 資料列，其他區塊保留 -> verify: `node --test src/db.test.ts`
  ```
  ok 7 - 升級到最新版時刪掉講章大綱的資料，其他佔位區塊保留，之後也不能再寫入講章大綱
  # pass 7
  # fail 0
  ```

### 5.6 修改節期

- [x] 幹事設定節期後，週報顯示新的名稱 -> verify: `node --test src/server.test.ts`
  ```
  ok 32 - 幹事設定節期後，週報顯示新的名稱
  ```
  既有行為，第一次執行就通過。
- [x] 送出空字串時恢復推算的節期 -> verify: `node --test src/server.test.ts`
  ```
  ok 33 - 節期送出空白時，恢復成推算的節期
  # pass 101
  # fail 0
  ```
- [x] 後台畫面可以改節期 -> verify: 截圖 `screenshots/stage-0/occasion.jpg`（`npm run demo` 後操作）
  截圖：`screenshots/stage-0/occasion.jpg`。展示版實測：存入「設立七十週年感恩主日」後標題跟著變；清空再存，恢復為「待降節第三主日．普世聖經紀念主日」。

### 5.7 停用

- [x] 停用的單位不出現在單位列表，也不在催稿名單裡 -> verify: `node --test src/repo.test.ts`
- [x] 停用的成員無法登入 LIFF，回 403 -> verify: `node --test src/server.test.ts`
- [x] 停用的規則不再產生新場次 -> verify: `node --test src/repo.test.ts`
- [x] 停用單位後，它的規則不再產生新場次 -> verify: `node --test src/repo.test.ts`
- [x] 停用規則時，刪除未截稿週裡、沒人動過的空白場次 -> verify: `node --test src/repo.test.ts`
- [x] 停用規則時，有人改過任何欄位（包括只改地點）的場次保留 -> verify: `node --test src/repo.test.ts`
- [x] 停用單位時，它所有規則的未來空白場次一併刪除 -> verify: `node --test src/repo.test.ts`
- [x] 停用端點回傳刪除的筆數 -> verify: `node --test src/server.test.ts`
- [x] 已截稿的週、已有人填內容的場次不受影響 -> verify: `node --test src/repo.test.ts`
- [x] `GET /api/admin/rules` 列出使用中的規則 -> verify: `node --test src/server.test.ts`
- [x] 後台三個列表都有停用按鈕 -> verify: 截圖 `screenshots/stage-0/deactivate.jpg`、`screenshots/stage-0/deactivate-units.jpg`。展示版實測：停用「早禱會」規則後顯示「已停用，移除 13 筆未來的空白場次」，該規則從列表消失
- [x] （實作時發現）停用的成員用同一個 LINE 代碼重新綁定後恢復使用 -> verify: `node --test src/server.test.ts`
- [x] （實作時發現）停用的單位用同一個名稱重新新增後恢復使用 -> verify: `node --test src/server.test.ts`
  ```
  （node --test src/repo.test.ts src/server.test.ts）
  ok 24 - 停用的單位不出現在單位列表，也不在催稿名單裡
  ok 25 - 停用的規則不再產生新場次
  ok 26 - 停用單位後，它的規則不再產生新場次
  ok 27 - 停用規則時，刪除未截稿週裡沒人動過的空白場次
  ok 28 - 停用規則時，有人改過任何欄位的場次保留，已截稿的週也不動
  ok 29 - 停用單位時，它所有規則的未來空白場次一併刪除
  ok 63 - 停用的成員無法再使用 LIFF 頁面
  ok 64 - 停用的成員重新綁定後可以再使用
  ok 65 - 停用的單位用同一個名稱重新新增後恢復使用
  ok 66 - 後台列出使用中的規則，停用規則後回傳清掉的空白場次筆數
  # pass 66
  # fail 0
  ```
  第 28 條在實作後才寫，已用反向驗證確認有效。

### 5.8 出刊快照

- [x] 標記出刊時存下當下的週報 -> verify: `node --test src/server.test.ts`（實作時改在伺服器層測試：排版在 render.ts，存快照由 server.ts 負責）
- [x] 出刊後團契改了跨週消息，`/printed` 仍然是原本的內容，即時版會變 -> verify: `node --test src/server.test.ts`
- [x] 重複標記出刊時覆蓋快照 -> verify: `node --test src/repo.test.ts`
- [x] 沒有快照的週，`/printed` 回 404 -> verify: `node --test src/server.test.ts`
- [x] 後台在已出刊的週顯示「看已出刊版本」 -> verify: 截圖 `screenshots/stage-0/printed.png`。展示版實測：標記出刊後出現「看已出刊版本」，打開回 200
- [x] 沒有 `settings.json` 時使用預設值 -> verify: `node --test src/settings.test.ts`
- [x] `settings.json` 缺少某個欄位時，用預設值補上 -> verify: `node --test src/settings.test.ts`
- [x] 寫入設定時，不認得的欄位原樣保留 -> verify: `node --test src/settings.test.ts`
- [x] `settings.json` 不是合法 JSON 時，丟出寫明檔案路徑的錯誤 -> verify: `node --test src/settings.test.ts`
- [x] `settings.json` 不進 git -> verify: `git check-ignore settings.json`
- [x] 沒設定保留期限時，任何快照都不會被刪除 -> verify: `node --test src/repo.test.ts`
- [x] 保留 30 天時，主日早於 30 天前的快照會刪除，較新的保留 -> verify: `node --test src/repo.test.ts`
- [x] 快照刪除後，該週的週報資料仍在，即時版仍能打開 -> verify: `node --test src/server.test.ts`
- [x] 保留期限設成 0、90、30、7 以外的值時回 400 -> verify: `node --test src/server.test.ts`
- [x] 幹事載入後台時，會清掉過期的快照 -> verify: `node --test src/server.test.ts`
- [x] 後台可以選擇保留期限，旁邊有說明文字 -> verify: 截圖 `screenshots/stage-0/retention.jpg`。展示版實測：選 30 天後顯示「已更新出刊版本的保留期限」，`demo-settings.json` 寫入 30
  ```
  （node --test src/settings.test.ts src/repo.test.ts src/server.test.ts）
  ok 30 - 重複標記出刊時覆蓋快照，只留最後一次
  ok 31 - 保留 30 天時，主日早於 30 天前的快照會刪除，較新的保留
  ok 32 - 保留期限設為 0（永不刪除）時，任何快照都不會被刪除
  ok 70 - 標記出刊後，可以打開當時存下的週報
  ok 71 - 出刊後團契改了跨週消息，出刊版本不變，即時版會變
  ok 72 - 沒有出刊版本的週，打開出刊版本回 404
  ok 73 - 快照保留期限只接受 0、90、30、7 天，設定會寫進 settings.json
  ok 74 - 幹事載入後台時清掉過期的快照，週報資料仍在，即時版仍能打開
  ok 75 - 沒有 settings.json 時使用預設值
  ok 76 - settings.json 裡的值優先於預設值
  ok 77 - settings.json 缺少某個欄位時，用預設值補上
  ok 78 - settings.json 不是合法 JSON 時，丟出寫明檔案路徑的錯誤
  ok 79 - 寫入設定時，不認得的欄位原樣保留
  # pass 79
  # fail 0
  ```
  `git check-ignore settings.json` 輸出 `settings.json`（exit 0）。
  第 71、72、30、77 條在實作後才寫，第一次執行就通過；第 71 條已用反向驗證確認有效。

### 5.9 收尾

- [x] README 更新：講章大綱、初次設定步驟、`/printed`、`settings.json`，以及「備份要包含資料庫和 `settings.json`」 -> verify: `grep -n "講章\|settings.json\|printed" README.md`
  ```
  11:全部是單一來源、不需要協作。週報不放講章大綱。各單位的內容則幾乎都能提前數週決定。
  30:幹事在後台改的設定（目前只有出刊版本保留期限）存在 `settings.json`，同樣不進版控；
  40:| `SETTINGS_PATH` | `settings.json` 放在哪裡，預設是專案根目錄 | 使用預設位置 |
  81:| `/bulletin/2026-09-20/printed?token=...` | 按「標記已出刊」當下存下的版本，之後的修改不影響它 |
  125:完整備份是兩個檔案：`DB_PATH` 指到的資料庫，以及 `SETTINGS_PATH` 指到的 `settings.json`。
  ```
- [x] 全部測試通過 -> verify: `npm test`
  ```
  # tests 124
  # suites 0
  # pass 124
  # fail 0
  # cancelled 0
  # skipped 0
  # todo 0
  ```
- [x] （額外驗證）用 master 的程式建立含範例資料的舊版資料庫，再用新程式開啟 -> verify: 暫存腳本 `make-old.ts` / `open-new.ts`
  ```
  舊庫 user_version 0 佔位區塊 [ 'sermon' ] 項目數 72
  升級後 user_version 3 佔位區塊 [] 項目數 72 快照表 true
  外鍵檢查 0 筆問題
  ```

---

## 6. Claude 自行決定

| 決定 | 原因 |
| --- | --- |
| 截稿時間設定值移到階段 1 | 階段 1 要依類別分開截稿，現在做成單一設定值，之後還得整個重寫 |
| 不加「補週與骨架」按鈕 | 後台每次載入都已經自動補週與骨架 |
| 佔位清單只留一份，放在 `repo.ts` | 帶標題的那份搬過去；放 `render.ts` 會造成循環引用 |
| 快照重複標記時覆蓋 | 需要的是「印出去的那一份」，不需要歷史紀錄 |
| 保留期限預設「永不刪除」 | 沒有人設定時，不應該自動刪掉任何東西 |
| 保留期限以主日日期計算，不以出刊時間計算 | 幹事看的是「哪一週的週報」，用主日日期比較直覺 |
| 過期快照在幹事載入後台時清除 | 沿用現有的「進站就補週」做法，不必多一個排程 |
| `settings.json` 的位置可以用 `SETTINGS_PATH` 指定 | 跟 `DB_PATH` 一樣，部署時可以指定到固定的資料夾 |
| `settings.json` 壞掉時拒絕啟動 | 保留期限牽涉刪除，靜默改用預設值可能刪掉不該刪的東西，也可能讓人以為設定有效 |
| 不做重新啟用 | 沒有人提出這個需求；要恢復就重新新增 |
| 停用單位時一併停止它的規則 | 否則停用的單位還會繼續長出新的場次 |
| D4 只刪 `updated_via = 'system'` 的場次 | 「沒人填過內容」最嚴格的判斷：連只改過地點的都保留，避免刪掉有人動過的資料 |
| 分支名稱 `stage-0`，從 `master` 開出 | repo 沒有 `main`，`master` 就是主分支 |

---

## 7. 未決：是否改成多教會平台（2026-12-08 提出）

- 現在的設計：一套系統只服務一間教會，裝在那間教會自己的主機上；後台只有一組共用密碼。
- 提議：做成一個網站服務，每間教會自己建立空間、有自己的帳號，各自管理。
- 影響範圍（粗估，未細算）：
  - 7 張資料表都要加上「屬於哪間教會」
  - `repo.ts` 裡約 40 個查詢都要限定在自己教會
  - 要有帳號註冊、登入、忘記密碼的流程
  - 每間教會各自的 LINE 設定
  - 要有防止看到別間教會資料的測試
  - 估計 3–5 週
- 定案前，階段 0 的哪些項目會受影響：停用、快照都要多一個「教會」維度；時區、小錯誤、講章大綱不受影響。
- 你的選擇：**A（2026-12-08）**。維持單一教會，階段 0 照計畫進行；多教會平台列為「試點之後再評估」。
