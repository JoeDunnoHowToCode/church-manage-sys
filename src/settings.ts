// 幹事能在後台修改的設定，存在資料庫的 setting 表（Vercel 上的檔案是唯讀的）。機密仍放在環境變數。
// 預設值在 settings.example.json，資料庫裡沒有的設定就用預設值。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Db, all, run } from './db.ts';

export interface Settings {
  snapshotRetentionDays: number;
}

// 快照保留天數的選項，0 代表永不刪除。
export const RETENTION_CHOICES = [0, 90, 30, 7];

const EXAMPLE_PATH = fileURLToPath(new URL('../settings.example.json', import.meta.url));

export async function loadSettings(db: Db): Promise<Settings> {
  const settings = JSON.parse(readFileSync(EXAMPLE_PATH, 'utf8')) as Settings;
  const rows = await all<{ key: string; value: string }>(db, 'SELECT key, value FROM setting');
  for (const { key, value } of rows) {
    if (key in settings) (settings as unknown as Record<string, unknown>)[key] = JSON.parse(value);
  }
  // 保留期限牽涉刪除快照，值壞掉就停下來，不靜默改用預設值。
  if (!RETENTION_CHOICES.includes(settings.snapshotRetentionDays)) {
    throw new Error(`設定 snapshotRetentionDays 的值 ${settings.snapshotRetentionDays} 不合法，只能是 ${RETENTION_CHOICES.join('、')}`);
  }
  return settings;
}

export async function saveSettings(db: Db, changes: Partial<Settings>): Promise<void> {
  for (const [key, value] of Object.entries(changes)) {
    await run(
      db,
      'INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value),
    );
  }
}
