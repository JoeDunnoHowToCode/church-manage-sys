// 資料庫連線與初始化。本機是單一 SQLite 檔案，正式環境是 Turso（雲端版 SQLite），兩邊用同一套 SQL。
import { createClient, type Client, type InValue, type Transaction } from '@libsql/client';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Db = Client;
// 能執行 SQL 的對象：連線本身，或進行中的交易。交易裡的查詢一定要走交易物件，否則不在交易內。
export type Exec = Client | Transaction;

const SCHEMA_PATH = fileURLToPath(new URL('../db/schema.sql', import.meta.url));
const MIGRATIONS_DIR = fileURLToPath(new URL('../db/migrations/', import.meta.url));

// 沒寫通訊協定的位置視為本機檔案路徑，例如 bulletin.db 或測試的暫存檔。
function toUrl(location: string): string {
  return location.includes(':') ? location : `file:${location}`;
}

// schema.sql 是第 1 版，之後的改動一律寫成 db/migrations/NNN-說明.sql，從 002 開始編號。
// 新庫與舊庫走同一條路：先有第 1 版，再依序升級，所以不會出現兩種結構。
export async function openDb(
  location = 'file:bulletin.db',
  migrationsDir = MIGRATIONS_DIR,
  authToken?: string,
): Promise<Db> {
  const db = createClient({ url: toUrl(location), authToken });
  try {
    await db.execute('PRAGMA foreign_keys = ON');
    if (!(await hasSchema(db))) await db.executeMultiple(readFileSync(SCHEMA_PATH, 'utf8'));
    await ensureVersionTable(db);
    await migrate(db, migrationsDir);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// 版號記在 schema_version 表，不用 PRAGMA user_version：Turso 雲端不能寫 user_version。
// 還沒有這張表的舊庫從 user_version 接續（讀得到），0 與全新的庫都視為第 1 版。
async function ensureVersionTable(db: Db): Promise<void> {
  await db.execute('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  if (await get(db, 'SELECT version FROM schema_version')) return;
  await run(db, 'INSERT INTO schema_version (version) VALUES (?)', Math.max(await getUserVersion(db), 1));
}

// 每個升級檔包在一個交易裡，失敗就整個檔案退回，版本號也跟著退回。
async function migrate(db: Db, dir: string): Promise<void> {
  let version = (await get<{ version: number }>(db, 'SELECT version FROM schema_version'))!.version;
  const migrations = listMigrations(dir);
  const latest = migrations.at(-1)?.number ?? 1;
  if (version > latest) {
    throw new Error(`資料庫版本 ${version} 比程式認得的版本 ${latest} 新，請改用較新的程式`);
  }
  for (const { number, file } of migrations) {
    if (number <= version) continue;
    const tx = await db.transaction('write');
    try {
      await tx.executeMultiple(readFileSync(join(dir, file), 'utf8'));
      await run(tx, 'UPDATE schema_version SET version = ?', number);
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw new Error(`升級檔 ${file} 執行失敗，已退回`, { cause: error });
    } finally {
      tx.close();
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

async function getUserVersion(db: Db): Promise<number> {
  return (await get<{ user_version: number }>(db, 'PRAGMA user_version'))?.user_version ?? 0;
}

async function hasSchema(db: Db): Promise<boolean> {
  const row = await get(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'item'");
  return row !== undefined;
}

// 查詢結果轉成一般物件：回傳給前端或拿來比對時只需要欄位本身。
export async function all<T>(db: Exec, sql: string, ...args: InValue[]): Promise<T[]> {
  const { rows } = await db.execute({ sql, args });
  return rows.map((row) => ({ ...row }) as T);
}

export async function get<T>(db: Exec, sql: string, ...args: InValue[]): Promise<T | undefined> {
  return (await all<T>(db, sql, ...args))[0];
}

export async function run(
  db: Exec,
  sql: string,
  ...args: InValue[]
): Promise<{ changes: number; lastInsertRowid: number }> {
  const result = await db.execute({ sql, args });
  return { changes: result.rowsAffected, lastInsertRowid: Number(result.lastInsertRowid) };
}

// SQLite 沒有布林型別，存成 0 與 1。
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
