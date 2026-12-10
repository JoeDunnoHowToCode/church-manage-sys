// 匯出。系統壞掉或沒人維護時，幹事拿這些檔案回去用 Word 排版就能照常出刊。
import { type Db, all } from './db.ts';
import { itemsForWeek } from './repo.ts';
import type { IsoDate } from './week.ts';

const TABLES = ['unit', 'member', 'week', 'rule', 'item', 'confirmation', 'placeholder', 'bulletin_snapshot', 'setting'];

// Excel 在 Windows 預設用系統編碼讀 CSV，沒有 BOM 中文會變亂碼。
const BOM = '\uFEFF';

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvRows(rows: unknown[][]): string {
  return BOM + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

// 單週的項目，欄位順序照週報上的閱讀順序。
export async function weekCsv(db: Db, sunday: IsoDate): Promise<string> {
  const header = ['分類', '單位', '日期', '時間', '地點', '主題', '主理', '內文'];
  const rows = (await itemsForWeek(db, sunday)).map((item) => [
    item.category,
    item.unitName,
    item.eventDate,
    item.eventTime,
    item.place,
    item.topic,
    item.leader,
    item.body,
  ]);
  return csvRows([header, ...rows]);
}

// 全庫傾印，作為離線備份。資料庫檔案本身也可以直接複製。
export async function dumpJson(db: Db): Promise<string> {
  const dump: Record<string, unknown[]> = {};
  for (const table of TABLES) {
    dump[table] = await all(db, `SELECT * FROM ${table}`);
  }
  return JSON.stringify(dump, null, 2);
}
