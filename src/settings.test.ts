import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, run } from './db.ts';
import { loadSettings, saveSettings } from './settings.ts';

// 設定存在資料庫的 setting 表：Vercel 上的檔案是唯讀的，寫不了 settings.json。
test('存了保留天數之後，重新開啟資料庫讀得到同一個值', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'settings-')), 'bulletin.db');
  const first = await openDb(file);
  await saveSettings(first, { snapshotRetentionDays: 30 });
  first.close();

  const db = await openDb(file);

  assert.equal((await loadSettings(db)).snapshotRetentionDays, 30);
});

test('沒存過設定時，讀到 settings.example.json 的預設值', async () => {
  const db = await openDb(':memory:');

  assert.deepEqual(await loadSettings(db), { snapshotRetentionDays: 0 });
});

// 保留期限牽涉刪除快照，值壞掉就停下來，不靜默改用預設值。
test('資料庫裡的保留天數不合法時拋出錯誤，不改用預設值', async () => {
  const db = await openDb(':memory:');
  await run(db, "INSERT INTO setting (key, value) VALUES ('snapshotRetentionDays', '45')");

  await assert.rejects(loadSettings(db), /snapshotRetentionDays/);
});
