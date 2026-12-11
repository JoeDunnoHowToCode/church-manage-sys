# 週報系統

教會週報的內容協作系統。各單位在 LINE 裡填未來 13 週的計畫，每週四收到一則
「有異動嗎」的確認，幹事只審核改過的部分，然後輸出可列印的週報。

取代的是「每週向十個單位催稿」這件事，不是排版軟體。

## 設計前提

週報上真正每週必變的三個區塊（出席統計、奉獻報告、代禱事項）
全部是單一來源、不需要協作。週報不放講章大綱。各單位的內容則幾乎都能提前數週決定。
所以系統的重心是**計畫與確認**，不是投稿。

視野永遠是往前 13 週，每週滾動一格，刻意不切齊曆年季度——各團契約在 9 月
改選，對齊曆年會讓新任者接到一個季度的殘骸。

## 需求

Node 24 以上。資料庫是 SQLite：本機是一個檔案（預設 `bulletin.db`），正式環境是 Turso（雲端版 SQLite），
兩邊用同一套 SQL，由 `@libsql/client` 連線。本機開發不需要另外安裝任何服務。

```bash
npm install
npm test
```

## 設定

複製 `.env.example` 成 `.env` 並填入。`.env` 不會進版控。

幹事在後台改的設定（目前只有出刊版本保留期限）存在資料庫的 `setting` 表；
沒設定過時使用 `settings.example.json` 裡的預設值。值不合法時系統拒絕啟動。

| 變數 | 取得方式 | 缺少時的影響 |
| --- | --- | --- |
| `LIFF_ID` | LINE Login channel 的 LIFF 分頁 | 前端無法初始化 |
| `LINE_CHANNEL_ID` | 同一個 LINE Login channel，Basic settings 的 Channel ID | 無法驗證身分 |
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE 官方帳號啟用 Messaging API 後，該 channel 的 Messaging API 分頁發行長期權杖 | 只有催稿推播不能用，其餘照常 |
| `ADMIN_TOKEN` | 自行產生一串長亂碼 | 幹事後台進不去 |
| `CHURCH_NAME` | 印在週報抬頭 | 顯示為「教會」 |
| `DATABASE_URL` | 本機填 `file:bulletin.db`；正式環境填 Turso 資料庫的 `libsql://` 網址 | 使用本機的 `bulletin.db` |
| `DATABASE_AUTH_TOKEN` | Turso 資料庫的存取權杖；本機檔案不用填 | 連不上 Turso |
| `CRON_SECRET` | 自行產生一串長亂碼；Vercel 排程呼叫催稿時會自動帶上 | 排程催稿一律被拒絕 |

### 兩個 channel 必須在同一個 provider 底下

系統用 LINE Login channel 認出是誰，再用 Messaging API channel 推播給他。
**LINE 的使用者 ID 是以 provider 為範圍發放的**：同一個 provider 底下的各 channel
拿到的是同一組 ID，不同 provider 則是不同的值。兩者分屬不同 provider 時，
幹事登記的 ID 推播不到本人，而催稿會靜默失效。

**provider 一旦指定就不能更改**，所以啟用 Messaging API 時選的 provider
必須和 LINE Login channel 相同。

自 2024 年 9 月起，Messaging API channel 不能在 LINE Developers Console 直接建立，
要先有 LINE 官方帳號，在 LINE Official Account Manager 裡啟用 Messaging API，
該 channel 才會出現在 Console。

LIFF 的 Endpoint URL 填 `https://你的網域/liff`。`liff.init()` 只在 Endpoint URL 本身或它底下的路徑運作，
所以團契端的頁面都放在 `/liff` 底下。`/liff` 是團契的設定頁：本週確認在上，固定聚會、其他聚會、
團契消息在下，點進去編輯，所以只需要一個 LIFF app。

想讓負責人不用翻推播訊息就能打開，可以在 LINE Official Account Manager 設定圖文選單，
按鈕連到 `https://liff.line.me/<LIFF_ID>`。這一步不用寫程式。

## 啟動

```bash
npm start
```

想先看看長什麼樣子，用範例資料跑展示版。它不讀 `.env`、不碰正式資料庫，只接受本機連線：

```bash
npm run demo
```

啟動後打開 `http://127.0.0.1:3100/admin?token=demo`。範例內容取自 2026/08/02 的週報，人名都換成職稱。
團契端的設定頁在 `http://127.0.0.1:3100/liff`，展示版用假的 LINE 登入，固定以少年團契的一位同工身分打開。

| 位置 | 用途 |
| --- | --- |
| `/liff` | 各單位的設定頁：本週確認、固定聚會、其他聚會、團契消息。也是 LIFF 的 Endpoint URL |
| `/liff/plan` | 舊的填寫頁網址，轉到 `/liff` |
| `/liff/preview` | 團契端看完整週報，佔位區塊只顯示位置 |
| `/admin?token=...` | 幹事後台 |
| `/bulletin/2026-09-20?token=...` | 可列印的週報，用瀏覽器列印成 PDF |
| `/bulletin/2026-09-20/printed?token=...` | 按「標記已出刊」當下存下的版本，之後的修改不影響它 |
| `/export/week.csv?sunday=...&token=...` | 當週內容 CSV |
| `/export/dump.json?token=...` | 全庫備份 |

## 每週流程

| 時間 | 誰 | 做什麼 |
| --- | --- | --- |
| 週四 | 系統 | 推播給尚未確認的單位（Vercel 排程在台北 10:00–10:59 之間呼叫 `/api/cron/nudge`） |
| 週四 | 各單位 | 點開確認頁，按「沒有異動」或改內容 |
| 週五 18:00 | 系統 | 截稿。沒回覆的沿用已審核的計畫 |
| 週五 | 幹事 | 後台只看「上次出刊後改過的項目」 |
| 週六 | 幹事 | 貼上財務、聖工分擔、禮拜程序，列印，按「標記已出刊」 |
| 週日 | — | 使用；視野前進一格 |

排程寫在 `vercel.json` 的 `crons`，部署到 Vercel 後自動生效。Vercel 排程用 UTC，
`0 2 * * 4` 就是台北週四 10:00；免費方案（Hobby）會在那一小時內的任一時間觸發。
不在 Vercel 上跑時，可以在本機手動推播：

```bash
npm run nudge
```

## 部署到 Vercel＋Turso

1. 在 [Turso](https://turso.tech) 建立資料庫，區域選東京附近，取得 `libsql://` 網址並產生存取權杖。
   第一次有人打開網站時，系統會自動建好所有資料表。
2. 在 [Vercel](https://vercel.com) 匯入這個 GitHub repo。`vercel.json` 已經設定好：
   所有路徑轉給 `api/index.ts`、函式放在東京（`hnd1`）、每週四的催稿排程。
3. 在 Vercel 專案的 Environment Variables 填入上面設定表的所有變數，
   其中 `DATABASE_URL`、`DATABASE_AUTH_TOKEN` 用第 1 步拿到的值。
4. 部署完成後確認 Turso 上的外鍵檢查有作用（在自己電腦上，用同樣的兩個變數執行）：

   ```bash
   node scripts/check-turso.ts
   ```

5. LINE Developers 後台把 LIFF 的 Endpoint URL 改成 `https://<Vercel 給的網址>/liff`。

## 初次設定順序

1. 幹事開 `/admin?token=...`，系統會自動建立未來 13 週
2. 新增各單位
3. 請各單位負責人開一次 LIFF 頁面，畫面會顯示一串 `U` 開頭的代碼
4. 幹事把代碼貼進「成員綁定」，選單位
5. 為固定聚會新增重複規則。規則只產生日期時間地點，主題與主理由單位自己填

## 刻意不做的事

| 區塊 | 原因 |
| --- | --- |
| 聖工分擔排班表 | 請假調班的連鎖反應是另一個完整的排程問題 |
| 奉獻報告與財務統計 | 個人財務資料，風險最高而協作收益最低 |
| 禮拜程序 | 單一來源，不需要協作 |
| 講章大綱 | 週報不放（2026/10/22 教會確認） |
| AI 金句推薦 | 與「各單位會不會自己填」這個待驗證的假設無關 |
| 聖經全文資料庫 | 週報引用一節屬合理使用，存全文則需授權 |

以上區塊在週報上留佔位，由幹事貼圖或貼文字。

## 這個系統壞掉的時候

完整備份就是資料庫本身（本機的 `bulletin.db`，或 Turso 上的資料庫），設定與出刊版本都在裡面。
後台的「全庫備份」會匯出 JSON，包含出刊版本與設定；「匯出 CSV」會給幹事一份可直接貼進 Word
的當週內容。系統沒人維護時，照這條路走就能繼續出刊。

## 已知待確認

總會奉獻主日落在每月第三個主日、十二月第二個、紀念主日落在第一個——
這個序位是比對 2026 年行事曆歸納出來的，尚未跨年度驗證。
幹事在後台改過的節期會標成 `local` 並優先於推算結果。
