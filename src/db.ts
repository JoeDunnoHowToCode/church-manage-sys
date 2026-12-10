// SQLite 連線與初始化。整個資料庫是單一檔案，複製它就是一份完整備份。
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Db = DatabaseSync;

const SCHEMA_PATH = fileURLToPath(new URL('../db/schema.sql', import.meta.url));
const MIGRATIONS_DIR = fileURLToPath(new URL('../db/migrations/', import.meta.url));

// schema.sql 是第 1 版，之後的改動一律寫成 db/migrations/NNN-說明.sql，從 002 開始編號。
// 新庫與舊庫走同一條路：先有第 1 版，再依序升級，所以不會出現兩種結構。
export function openDb(path = 'bulletin.db', migrationsDir = MIGRATIONS_DIR): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (!hasSchema(db)) {
    db.exec(readFileSync(SCHEMA_PATH, 'utf8'));
    db.exec('PRAGMA user_version = 1');
  }
  migrate(db, migrationsDir);
  return db;
}

// 每個升級檔包在一個交易裡，失敗就整個檔案退回，版本號也跟著退回。
function migrate(db: Db, dir: string): void {
  let version = Math.max(getUserVersion(db), 1);
  const migrations = listMigrations(dir);
  const latest = migrations.at(-1)?.number ?? 1;
  if (version > latest) {
    throw new Error(`資料庫版本 ${version} 比程式認得的版本 ${latest} 新，請改用較新的程式`);
  }
  for (const { number, file } of migrations) {
    if (number <= version) continue;
    db.exec('BEGIN');
    try {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.exec(`PRAGMA user_version = ${number}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`升級檔 ${file} 執行失敗，已退回`, { cause: error });
    }
    version = number;
  }
}

// 編號必須從 002 起連續不重複。重複或跳號多半是合併分支時撞號，照順序跑會套錯結構。
function listMigrations(dir: string): { number: number; file: string }[] {
  if (!existsSync(dir)) return [];
  const migrations = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => ({ number: Number.parseInt(file, 10), file }));
  migrations.forEach(({ number, file }, index) => {
    if (number !== index + 2) throw new Error(`升級檔編號應為 ${index + 2}，卻是 ${file}`);
  });
  return migrations;
}

function getUserVersion(db: Db): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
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
