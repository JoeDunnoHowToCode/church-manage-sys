import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { all, get, openDb, run, type Db } from './db.ts';

// 每個測試用自己的升級檔資料夾，內容寫在測試裡，一眼就看得出在測什麼。
function migrationsDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

// 版號記在 schema_version 表：Turso 雲端不能寫 PRAGMA user_version。
async function schemaVersion(db: Db): Promise<number> {
  return (await get<{ version: number }>(db, 'SELECT version FROM schema_version'))!.version;
}

test('全新資料庫會跑完所有升級檔，版本號等於最新的編號', async () => {
  const dir = migrationsDir({
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '003-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  });

  const db = await openDb(':memory:', dir);

  assert.equal(await schemaVersion(db), 3);
  await run(db, "INSERT INTO unit (name, category, note, color) VALUES ('青年團契', 'fellowship', '備註', '藍')");
});

test('已有資料表但版本號為 0 的舊資料庫視為第 1 版，從 002 開始升級且資料保留', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'old.db');
  const old = await openDb(file, migrationsDir({}));
  await run(old, "INSERT INTO unit (name, category) VALUES ('青年團契', 'fellowship')");
  // 還沒有 schema_version 表的舊庫，版號只記在 user_version。
  await run(old, 'DROP TABLE IF EXISTS schema_version');
  await run(old, 'PRAGMA user_version = 0');
  old.close();

  const db = await openDb(file, migrationsDir({ '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;' }));

  assert.equal(await schemaVersion(db), 2);
  assert.deepEqual(
    { ...(await get<object>(db, 'SELECT name, note FROM unit')) },
    { name: '青年團契', note: null },
  );
});

test('只有 user_version 的舊庫從下一號接著升級，舊的升級檔不重跑，資料保留', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'v3.db');
  const two = {
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '003-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  };
  const old = await openDb(file, migrationsDir(two));
  await run(old, "INSERT INTO unit (name, category) VALUES ('青年團契', 'fellowship')");
  await run(old, 'DROP TABLE schema_version');
  await run(old, 'PRAGMA user_version = 3');
  old.close();

  const db = await openDb(file, migrationsDir({ ...two, '004-add-size.sql': 'ALTER TABLE unit ADD COLUMN size INTEGER;' }));

  assert.equal(await schemaVersion(db), 4);
  assert.deepEqual(
    { ...(await get<object>(db, 'SELECT name, size FROM unit')) },
    { name: '青年團契', size: null },
  );
});

test('升級檔執行失敗時整個檔案退回，版本號不變', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'broken.db');
  const broken = migrationsDir({
    '002-half-done.sql': 'ALTER TABLE unit ADD COLUMN note TEXT; INSERT INTO no_such_table VALUES (1);',
  });

  await assert.rejects(openDb(file, broken));

  const db = await openDb(file, migrationsDir({}));
  assert.equal(await schemaVersion(db), 1);
  const columns = (await all<{ name: string }>(db, 'PRAGMA table_info(unit)')).map((c) => c.name);
  assert.equal(columns.includes('note'), false);
});

test('資料庫版本比程式知道的還新時拒絕開啟', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'future.db');
  const future = await openDb(file, migrationsDir({ '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;' }));
  future.close();

  await assert.rejects(openDb(file, migrationsDir({})), /版本/);
});

test('升級檔編號重複時拒絕開啟', async () => {
  const dir = migrationsDir({
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '002-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  });

  await assert.rejects(openDb(':memory:', dir), /編號/);
});

test('升級檔編號跳號時拒絕開啟', async () => {
  const dir = migrationsDir({
    '002-add-note.sql': 'ALTER TABLE unit ADD COLUMN note TEXT;',
    '004-add-color.sql': 'ALTER TABLE unit ADD COLUMN color TEXT;',
  });

  await assert.rejects(openDb(':memory:', dir), /編號/);
});

test('升級到最新版時刪掉講章大綱的資料，其他佔位區塊保留，之後也不能再寫入講章大綱', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'db-')), 'sermon.db');
  const old = await openDb(file, migrationsDir({}));
  await old.executeMultiple(`INSERT INTO week (sunday, seq, deadline_at) VALUES ('2026-08-02', 31, '2026-07-31T18:00');
            INSERT INTO placeholder (sunday, block, text) VALUES ('2026-08-02', 'sermon', '講章');
            INSERT INTO placeholder (sunday, block, text) VALUES ('2026-08-02', 'finance', '奉獻');`);
  old.close();

  const db = await openDb(file);

  const blocks = (await all<{ block: string }>(db, 'SELECT block FROM placeholder')).map((r) => r.block);
  assert.deepEqual(blocks, ['finance']);
  await assert.rejects(
    run(db, "INSERT INTO placeholder (sunday, block, text) VALUES ('2026-08-02', 'sermon', '講章')"),
  );
});
