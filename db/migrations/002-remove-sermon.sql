-- 週報不放講章大綱（Haw 10/22）。SQLite 不能修改 CHECK 條件，所以重建 placeholder 表。
-- placeholder 沒有被其他表參照，直接刪除重建不會違反外鍵。
DELETE FROM placeholder WHERE block = 'sermon';

CREATE TABLE placeholder_new (
  sunday      TEXT NOT NULL REFERENCES week(sunday),
  block       TEXT NOT NULL CHECK (block IN ('finance', 'roster', 'liturgy')),
  -- 圖片以 data URL 存在資料庫裡，備份資料庫檔案時一起帶走。
  image_data  TEXT,
  text        TEXT,
  PRIMARY KEY (sunday, block)
);

INSERT INTO placeholder_new (sunday, block, image_data, text)
  SELECT sunday, block, image_data, text FROM placeholder;

DROP TABLE placeholder;
ALTER TABLE placeholder_new RENAME TO placeholder;
