-- 幹事在後台改的設定。原本存在 settings.json，但 Vercel 上的檔案是唯讀的，所以搬進資料庫。
-- 一個設定一列，值存成 JSON 文字，讀回時保留數字、布林等型別。
CREATE TABLE setting (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
