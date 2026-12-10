import { test } from 'node:test';
import assert from 'node:assert/strict';
import { get, openDb } from '../src/db.ts';
import { foreignKeysEnforced } from './check-turso.ts';

test('外鍵檢查有作用時回傳 true，試寫的資料退回不留下', async () => {
  const db = await openDb(':memory:');

  assert.equal(await foreignKeysEnforced(db), true);
  assert.equal(await get(db, "SELECT id FROM member WHERE line_user_id = 'Ucheck-foreign-key'"), undefined);
});

test('外鍵檢查關掉時回傳 false，試寫的資料一樣退回', async () => {
  const db = await openDb(':memory:');
  await db.execute('PRAGMA foreign_keys = OFF');

  assert.equal(await foreignKeysEnforced(db), false);
  assert.equal(await get(db, "SELECT id FROM member WHERE line_user_id = 'Ucheck-foreign-key'"), undefined);
});
