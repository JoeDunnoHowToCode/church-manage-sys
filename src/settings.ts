// 幹事能在後台修改的設定，存在 settings.json。機密仍放在 .env。
// settings.json 不進版控，發新版本時才不會蓋掉幹事改過的值；預設值在 settings.example.json。

export interface Settings {
  snapshotRetentionDays: number;
}

export function loadSettings(path: string): Settings {
  return {} as Settings;
}
