# 計畫：幹事後台改成分頁（方案 B）

狀態：**實作完成（2026-12-10），PR 等你審閱**
建立日期：2026-12-10　｜　分支：`feat/admin-tabs`（從 `master` 開）
軌道：一般功能（Gate 1–3）。只改畫面，不改 API、不改資料庫。

---

## 1. 你的選擇

- 問題：後台全部擠在一長條（實測整頁約 4700 px 高），每週要做的事和一年才改一次的設定混在一起。
- 三個方案：A 單頁＋收合、B 分頁、C 深色側欄。示意稿在主資料夾的 `screenshots/admin-layout/`（`0-current.png` 是現況）。
- 你的選擇：**B 分頁（2026-12-10）**。

## 2. 設計草圖

### 2.1 版面

```
┌ 深藍頂列（固定在上方）────────────────────────────────┐
│ 幹事後台　第 50 週 待降節第三主日…　　 [主日選單] 重新整理 │
│ [本週 ⑥] [週報內容] [單位與成員] [設定]                    │
└────────────────────────────────────────────────────┘
  錯誤／完成訊息（四個分頁共用，放在分頁上方）
  ── 目前分頁的內容（白色卡片，灰底） ──
```

| 分頁 | 放什麼 | 現在的 id |
| --- | --- | --- |
| 本週 `#week` | 動作列：狀態標籤、截稿時間、預覽列印、看已出刊版本、**標記已出刊**；三個數字卡（未確認單位數、上次出刊後改過幾筆、幹事代填率）；尚未確認的單位；上次出刊後改過的項目；收合的「本週調整」（重新開放、節期） | `open` `open-printed` `generate` `status` `fill-rate` `pending` `changed` `reopen-at` `reopen` `occasion` `save-occasion` |
| 週報內容 `#content` | 本週全部項目、新增／編輯表單、佔位區塊 | `items` `item-form` `placeholders` |
| 單位與成員 `#setup` | 單位清單與新增、成員綁定 | `units` `add-unit` `members` `add-member` |
| 設定 `#settings` | 重複規則、出刊版本保留期限（含說明）、資料匯出（匯出 CSV、全庫備份） | `rules` `add-rule` `retention` `csv` `dump` |

- 頂列：`主日選單`、`重新整理` 四個分頁都要用，所以放頂列。
- 「本週」分頁標籤上的數字＝尚未確認的單位數，0 的時候不顯示。

### 2.2 按鈕分三級（只用在後台）

| 層級 | 長相 | 哪些按鈕 |
| --- | --- | --- |
| 主要 | 實心深藍（沿用 `primary`） | 標記已出刊、新增／儲存修改、佔位區塊的儲存 |
| 次要 | 外框（沿用 `ghost`） | 預覽列印、看已出刊版本、編輯、重新開放、儲存節期、新增單位、綁定、新增規則 |
| 不常用 | 純文字底線（新增 `quiet`） | 重新整理、匯出 CSV、全庫備份 |

刪除、停用維持紅色（沿用 `danger`）。

### 2.3 分頁怎麼切換

- 網址後面的 `#` 記住目前分頁，例如 `/admin?token=…#settings`。
  - 重新整理頁面會停在同一個分頁；瀏覽器的上一頁也能用。
  - 沒有 `#`，或 `#` 後面不認得 → 顯示「本週」。
- `admin.html` 原本的 `<script>` 裡加約 15 行：讀 `location.hash`，顯示對應的 `<section>`、藏起其他三個，並把分頁標籤標成選中（`aria-selected`，螢幕閱讀器才知道目前在哪一頁）。
- 分頁區塊的 id 用 `tab-week` 這種，和網址的 `#week` 不同名。名字一樣的話，瀏覽器會自動捲到那個區塊，把頂列捲走。

### 2.4 邊界情況

- 在別的分頁按按鈕出錯 → 錯誤訊息在分頁上方，每個分頁都看得到。
- 按「編輯」→ 表單和表格都在「週報內容」，不用跳分頁。
- 「看已出刊版本」沒有快照時照舊藏起來。
- 換主日 → 停在原本的分頁。

### 2.5 不做的事

- 不改 API、伺服器、資料庫、LIFF 頁面（`plan.html`、`confirm.html`、`preview.html` 的外觀不變）。
- 不做手機版排版（後台在桌機用）。
- 不做深色模式。這次的「明暗」是指深色頂列、白卡片、灰底的對比。
- 不加新功能、不改任何按鈕的行為。

## 3. 測試

新檔案 `src/admin-page.test.ts`：讀 `public/admin.html` 的文字來檢查，用 `node --test`，不需要新套件。

| 行為 | 怎麼測 |
| --- | --- |
| 搬動時沒有弄丟元素 | 程式裡每個 `$('…')` 用到的 id，在 HTML 裡都剛好出現一次（現在就會通過，先單獨 commit，當作搬家前的保險） |
| 有四個分頁，順序和連結正確 | 找出分頁標籤，比對文字與 `href` |
| 每個元素放在正確的分頁 | 切出每個 `<section id="tab-…">` 的內容，檢查 2.1 表格裡的 id 都在裡面 |
| 按鈕層級 | 檢查 `generate` 有 `primary`；`open` 有 `ghost`；`reload`、`csv`、`dump` 有 `quiet` |

**單元測試測不到的部分**：點分頁會不會切換、重新整理後是否停在同一頁、數字卡的數字。這些要真的在瀏覽器裡跑 JavaScript 才看得到。在 Node 裡模擬瀏覽器要加 `jsdom` 之類的套件，屬於「新增依賴」，要你另外核准。這次不加，改用內建瀏覽器開 `npm run demo` 實際操作，並截圖存證（見第 4 節最後幾項）。

## 4. 檢查清單

紅燈都是斷言失敗（例如 `error: '找不到 <section id="tab-week">'`、`'reload 要是 quiet，現在是 ghost'`），每個紅燈和綠燈各自一個 commit。第 8、9 項是實作時補上的（主日選單在頂列、本週調整收起來），計畫原本沒列。

- [x] 程式用到的 id 在 HTML 都剛好一個（保險測試，直接通過） -> verify: `node --test src/admin-page.test.ts`
- [x] 頂列有四個分頁：本週、週報內容、單位與成員、設定，連到 `#week` `#content` `#setup` `#settings` -> verify: `node --test src/admin-page.test.ts`
- [x] 「本週」分頁含出刊、預覽、狀態、未確認單位、改過項目、重新開放、節期 -> verify: `node --test src/admin-page.test.ts`
- [x] 「週報內容」分頁含項目表格、新增表單、佔位區塊 -> verify: `node --test src/admin-page.test.ts`
- [x] 「單位與成員」分頁含單位、成員綁定 -> verify: `node --test src/admin-page.test.ts`
- [x] 「設定」分頁含重複規則、保留期限、匯出 CSV、全庫備份 -> verify: `node --test src/admin-page.test.ts`
- [x] 按鈕三級：標記已出刊是主要、預覽列印是次要、重新整理／CSV／備份是不常用 -> verify: `node --test src/admin-page.test.ts`
- [x] 主日選單與重新整理在頂列 -> verify: `node --test src/admin-page.test.ts`
- [x] 重新開放與節期收在預設收合的「本週調整」 -> verify: `node --test src/admin-page.test.ts`

```
ok 1 - 程式用到的每個 id，在 HTML 裡都剛好出現一次
ok 2 - 頂列有四個分頁，依序是本週、週報內容、單位與成員、設定
ok 3 - 「本週」分頁放出刊、預覽、狀態、未確認單位、改過項目、重新開放、節期
ok 4 - 「週報內容」分頁放項目表格、新增表單、佔位區塊
ok 5 - 「單位與成員」分頁放單位清單與新增、成員綁定
ok 6 - 「設定」分頁放重複規則、出刊版本保留期限、匯出 CSV、全庫備份
ok 7 - 按鈕分三級：標記已出刊是主要、預覽列印是次要、重新整理／CSV／備份是不常用
ok 8 - 主日選單與重新整理在頂列，切到哪個分頁都看得到
ok 9 - 重新開放與節期收在「本週調整」裡，預設是收起來的
```

- [x] 瀏覽器：點四個分頁都切得過去，網址 `#` 跟著變 -> verify: 內建瀏覽器開 `/admin?token=demo`，點「設定」

```
{ "hash": "#settings", "visible": ["settings"], "scrollY": 0 }
```

- [x] 瀏覽器：重新整理停在同一頁；`#abc` 或沒有 `#` 顯示「本週」；上一頁可用 -> verify: 內建瀏覽器重新整理、開 `#abc`、無 `#`、改到 `#content` 再按上一頁

```
重新整理後：{ "after_reload_hash": "#settings", "visible": ["settings"] }
#abc：     { "visible": ["week"], "selected": ["true","false","false","false"] }
無 #：     { "hash": "", "visible": ["week"], "selected": ["true","false","false","false"] }
上一頁：   { "to_content": ["content"], "after_back": ["week"], "hash": "#abc" }
```

- [x] 瀏覽器：數字卡和分頁標籤的數字與資料一致 -> verify: 內建瀏覽器讀 `#week` 分頁

```
{ "badge": ["6", false], "stats": ["6", "5", "0%"], "state": "開放中" }
```

  數字卡改成只顯示未確認單位「數」，不顯示「/總數」：範例資料有 9 個單位，但「教會」這種教會層級單位不一定要確認，分母容易誤導。

- [x] 瀏覽器：編輯一筆項目、儲存節期、標記已出刊、換主日仍然正常，主控台沒有錯誤 -> verify: 內建瀏覽器操作後讀主控台訊息

```
編輯：   { "formTitle": "編輯項目：教會", "notice": "已儲存修改", "edited": true, "stillContent": true }
節期：   { "notice": "已儲存節期", "headline": "第 50 週　測試節期" }
出刊：   { "notice": "已標記出刊", "state": "已出刊", "printedBtn": true }
換主日： { "visible": ["setup"], "headline": "第 51 週　待降節第四主日", "error": "" }
主控台： No console logs.
```

- [x] 全部測試與型別檢查通過 -> verify: `npm test && npm run typecheck`

```
# tests 151
# pass 151
# fail 0
# skipped 0
> tsc   （沒有錯誤）
```

- [x] 截圖存到 `screenshots/pr-9/`（四個分頁各一張） -> verify: `ls screenshots/pr-9/`

```
01-week.png  02-content.png  03-setup.png  04-settings.png
```

## 5. Claude 自行決定

- 分頁用網址 `#` 記住，好處是重新整理不會跳回第一頁。
- JavaScript 直接寫在 `admin.html` 的 `<script>` 裡，不另外開 `.js` 檔。另開檔案要在 `src/server.ts` 加路由；PR #7 的 Vercel 入口也要跟著處理。
- 不加 `jsdom`。分頁切換用瀏覽器實測加截圖驗證（見第 3 節）。
- 新樣式只套在後台。LIFF 頁面共用 `app.css`，所以新規則都加 `.admin` 前綴。
- PR #7（`deploy/vercel-turso`）沒有改 `public/`，這個分支和它不會衝突。
- 分頁區塊用 `` $(`tab-${name}`) `` 取得：保險測試只認得 `$('完整 id')`，寫成 `'tab-' + name` 會被當成一個叫 `tab-` 的 id。四個 `tab-*` 區塊已由各分頁的測試檢查。
- 瀏覽器實測：共用資料夾的 `.claude/launch.json` 這個 session 不能改，所以改在背景用 `DEMO_PORT=3101 node <worktree>/src/demo.ts` 啟動展示伺服器（資料檔放在暫存資料夾），再用內建瀏覽器開。

## 6. 需要核准的項目

無：不改資料庫結構、不刪資料、不對真人發送、不花錢、不加套件。按鈕分級只用在後台，不是新的全專案規矩。
