-- 週報系統的資料模型。日期一律以 'YYYY-MM-DD' 字串保存，時間以 'HH:MM' 保存。
-- 渲染永遠是資料的投影：沒有任何欄位由產出的 PDF 反向寫入。

PRAGMA foreign_keys = ON;

-- 投稿單位：各團契、事工小組、教會層級。
CREATE TABLE unit (
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL UNIQUE,
  category  TEXT    NOT NULL CHECK (category IN ('fellowship', 'ministry', 'church')),
  active    INTEGER NOT NULL DEFAULT 1
);

-- 成員由幹事在後台手動綁定 LINE 帳號，沒有自助註冊流程。
CREATE TABLE member (
  id            INTEGER PRIMARY KEY,
  line_user_id  TEXT    NOT NULL UNIQUE,
  display_name  TEXT    NOT NULL,
  unit_id       INTEGER REFERENCES unit(id),
  role          TEXT    NOT NULL CHECK (role IN ('contributor', 'secretary', 'pastor')),
  active        INTEGER NOT NULL DEFAULT 1
);

-- 一份週報一列，以主日日期為鍵。涵蓋範圍是該主日到下週六。
CREATE TABLE week (
  sunday           TEXT    PRIMARY KEY,
  seq              INTEGER NOT NULL,
  occasion         TEXT,
  occasion_source  TEXT    CHECK (occasion_source IN ('pct', 'liturgical', 'local')),
  deadline_at      TEXT    NOT NULL,
  locked           INTEGER NOT NULL DEFAULT 0,
  -- 最近一次產生 PDF 的時間。幹事的審核畫面用它篩出之後被改過的項目。
  generated_at     TEXT
);

-- 重複規則只生成時間骨架，不生成內容。
CREATE TABLE rule (
  id             INTEGER PRIMARY KEY,
  unit_id        INTEGER NOT NULL REFERENCES unit(id),
  category       TEXT    NOT NULL,
  -- RFC 5545 的 RRULE 內容，不含 DTSTART，例 'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=2'
  rrule          TEXT    NOT NULL,
  anchor         TEXT    NOT NULL,
  default_time   TEXT,
  default_place  TEXT,
  active         INTEGER NOT NULL DEFAULT 1
);

-- 一則消息一筆。骨架欄位由規則帶入可覆寫，內容欄位一律逐筆填寫。
CREATE TABLE item (
  id            INTEGER PRIMARY KEY,
  unit_id       INTEGER NOT NULL REFERENCES unit(id),
  category      TEXT    NOT NULL CHECK (category IN ('church', 'fellowship', 'presbytery', 'prayer', 'meeting')),

  event_date    TEXT,
  event_time    TEXT,
  place         TEXT,

  topic         TEXT,
  leader        TEXT,
  body          TEXT,

  start_sunday  TEXT    NOT NULL REFERENCES week(sunday),
  end_sunday    TEXT    NOT NULL REFERENCES week(sunday),
  sort_order    INTEGER NOT NULL DEFAULT 0,

  -- NULL 表示臨時新增，非由規則生成。
  rule_id       INTEGER REFERENCES rule(id),

  updated_at    TEXT    NOT NULL,
  updated_by    INTEGER REFERENCES member(id),
  -- 最後一次修改的來源，以及內容第一次由誰填入。後者用來計算幹事代填率。
  updated_via   TEXT    NOT NULL DEFAULT 'system' CHECK (updated_via IN ('system', 'member', 'admin')),
  filled_via    TEXT    CHECK (filled_via IN ('member', 'admin')),

  CHECK (end_sunday >= start_sunday)
);

-- 同一規則同一天只會有一筆，讓骨架生成可以重跑而不重複。
CREATE UNIQUE INDEX item_rule_occurrence ON item(rule_id, event_date) WHERE rule_id IS NOT NULL;
CREATE INDEX item_schedule ON item(start_sunday, end_sunday);

-- 週確認以整個單位為單位，不逐則確認。未確認即沿用已審核的計畫。
CREATE TABLE confirmation (
  sunday        TEXT    NOT NULL REFERENCES week(sunday),
  unit_id       INTEGER NOT NULL REFERENCES unit(id),
  confirmed_at  TEXT    NOT NULL,
  confirmed_by  INTEGER REFERENCES member(id),
  PRIMARY KEY (sunday, unit_id)
);

-- 不進系統的區塊：財務、聖工分擔、禮拜程序、講章大綱。幹事貼圖或自由文字。
CREATE TABLE placeholder (
  sunday      TEXT NOT NULL REFERENCES week(sunday),
  block       TEXT NOT NULL CHECK (block IN ('finance', 'roster', 'liturgy', 'sermon')),
  -- 圖片以 data URL 存在資料庫裡，備份資料庫檔案時一起帶走。
  image_data  TEXT,
  text        TEXT,
  PRIMARY KEY (sunday, block)
);
