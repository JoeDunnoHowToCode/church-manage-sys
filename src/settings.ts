// 幹事能在後台修改的設定，存在 settings.json。機密仍放在 .env。
// settings.json 不進版控，發新版本時才不會蓋掉幹事改過的值；預設值在 settings.example.json。
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Settings {
  snapshotRetentionDays: number;
}

const EXAMPLE_PATH = fileURLToPath(new URL('../settings.example.json', import.meta.url));

export function loadSettings(path: string): Settings {
  const defaults = JSON.parse(readFileSync(EXAMPLE_PATH, 'utf8')) as Settings;
  if (!existsSync(path)) return defaults;
  return { ...defaults, ...readJson(path) };
}

// 壞掉就停下來，不偷偷改用預設值：保留期限牽涉刪除，用錯值可能刪掉不該刪的東西。
function readJson(path: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path} 不是合法的 JSON，請修正或刪除後重新啟動`, { cause: error });
  }
}

// 先寫暫存檔再改名，寫到一半當機也不會留下壞掉的 settings.json。不認得的欄位原樣保留。
export function saveSettings(path: string, changes: Partial<Settings>): void {
  const current = existsSync(path) ? readJson(path) : {};
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ ...current, ...changes }, null, 2)}\n`);
  renameSync(temporary, path);
}
