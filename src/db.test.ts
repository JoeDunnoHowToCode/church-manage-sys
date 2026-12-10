import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db.ts';

// 每個測試用自己的升級檔資料夾，內容寫在測試裡，一眼就看得出在測什麼。
function migrationsDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

function userVersion(db: ReturnType<typeof openDb>): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

test('全新資料庫會跑完所有升級檔，版本號等於最新的編號', () => {
  const dir = migrationsDir({
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '003-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  });

  const db = openDb(':memory:', dir);

  assert.equal(userVersion(db), 3);
  db.prepare("INSERT INTO unit (name, category, note, color) VALUES ('青年團契', 'fellowship', '備註', '藍')").run();
});

test('已有資料表但版本號為 0 的舊資料庫視為第 1 版，從 002 開始升級且資料保留', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'old.db');
  const old = openDb(file, migrationsDir({}));
  old.prepare("INSERT INTO unit (name, category) VALUES ('青年團契', 'fellowship')").run();
  old.exec('PRAGMA user_version = 0');
  old.close();

  const db = openDb(file, migrationsDir({ '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;' }));

  assert.equal(userVersion(db), 2);
  assert.deepEqual(
    { ...(db.prepare('SELECT name, note FROM unit').get() as object) },
    { name: '青年團契', note: null },
  );
});

test('升級檔執行失敗時整個檔案退回，版本號不變', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'broken.db');
  const broken = migrationsDir({
    '002-half-done.sql': 'ALTER TABLE unit ADD COLUMN note TEXT; INSERT INTO no_such_table VALUES (1);',
  });

  assert.throws(() => openDb(file, broken));

  const db = openDb(file, migrationsDir({}));
  assert.equal(userVersion(db), 1);
  const columns = (db.prepare('PRAGMA table_info(unit)').all() as { name: string }[]).map((c) => c.name);
  assert.equal(columns.includes('note'), false);
});

test('資料庫版本比程式知道的還新時拒絕開啟', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'future.db');
  const future = openDb(file, migrationsDir({ '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;' }));
  future.close();

  assert.throws(() => openDb(file, migrationsDir({})), /版本/);
});

test('升級檔編號重複時拒絕開啟', () => {
  const dir = migrationsDir({
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '002-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  });

  assert.throws(() => openDb(':memory:', dir), /編號/);
});

test('升級檔編號跳號時拒絕開啟', () => {
  const dir = migrationsDir({
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '004-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  });

  assert.throws(() => openDb(':memory:', dir), /編號/);
});

test('升級到最新版時刪掉講章大綱的資料，其他佔位區塊保留，之後也不能再寫入講章大綱', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'sermon.db');
  const old = openDb(file, migrationsDir({}));
  old.exec(`INSERT INTO week (sunday, seq, deadline_at) VALUES ('2026-08-02', 31, '2026-07-31T18:00');
            INSERT INTO placeholder (sunday, block, text) VALUES ('2026-08-02', 'sermon', '講章');
            INSERT INTO placeholder (sunday, block, text) VALUES ('2026-08-02', 'finance', '奉獻');`);
  old.close();

  const db = openDb(file);

  const blocks = (db.prepare('SELECT block FROM placeholder').all() as { block: string }[]).map((r) => r.block);
  assert.deepEqual(blocks, ['finance']);
  assert.throws(() =>
    db.exec("INSERT INTO placeholder (sunday, block, text) VALUES ('2026-08-02', 'sermon', '講章')"),
  );
});
