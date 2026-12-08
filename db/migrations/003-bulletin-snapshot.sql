-- 出刊快照（D2-A）：按「標記已出刊」時存下整頁週報，日後消息被改也看得到當初印出的版本。
-- 重複標記就覆蓋，只保留最後一次印出的那一份。
CREATE TABLE bulletin_snapshot (
  sunday        TEXT PRIMARY KEY REFERENCES week(sunday),
  html          TEXT NOT NULL,
  generated_at  TEXT NOT NULL
);
