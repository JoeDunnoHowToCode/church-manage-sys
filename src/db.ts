// SQLite 連線與初始化。整個資料庫是單一檔案，複製它就是一份完整備份。
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Db = DatabaseSync;

const SCHEMA_PATH = fileURLToPath(new URL('../db/schema.sql', import.meta.url));

export function openDb(path = 'bulletin.db'): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (!hasSchema(db)) db.exec(readFileSync(SCHEMA_PATH, 'utf8'));
  return db;
}

function hasSchema(db: Db): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'item'")
    .get();
  return row !== undefined;
}

// node:sqlite 只接受 null、數字、字串與 Uint8Array，布林值要自己轉。
export function bool(value: boolean): number {
  return value ? 1 : 0;
}

let lastStamp = '';

// 時間戳在行程內嚴格遞增。同一毫秒內的兩次寫入若拿到相同字串，
// 「上次產生週報之後被改過」就會漏判那筆。
export function now(): string {
  const wall = new Date().toISOString();
  const stamp = wall > lastStamp ? wall : new Date(Date.parse(lastStamp) + 1).toISOString();
  lastStamp = stamp;
  return stamp;
}
