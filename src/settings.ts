// 幹事能在後台修改的設定，存在 settings.json。機密仍放在 .env。
// settings.json 不進版控，發新版本時才不會蓋掉幹事改過的值；預設值在 settings.example.json。
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Settings {
  snapshotRetentionDays: number;
}

const EXAMPLE_PATH = fileURLToPath(new URL('../settings.example.json', import.meta.url));

export function loadSettings(path: string): Settings {
  const defaults = JSON.parse(readFileSync(EXAMPLE_PATH, 'utf8')) as Settings;
  if (!existsSync(path)) return defaults;
  return { ...defaults, ...(JSON.parse(readFileSync(path, 'utf8')) as Partial<Settings>) };
}
