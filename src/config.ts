// 設定一律從環境變數讀取。機密放在 .env，不進版控。
import { existsSync } from 'node:fs';

// 由程式進入點呼叫。模組被 import 時不讀本機檔案，測試才不會吃到開發者的 .env。
export function loadEnv(path = '.env'): void {
  if (existsSync(path)) process.loadEnvFile(path);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`缺少環境變數 ${name}，請參考 .env.example 填寫 .env`);
  return value;
}

// 全部延遲讀取。ESM 的 import 會提升到呼叫端的設定程式碼之前，
// 在 import 時就取值會讀到還沒設定的環境變數。
export const config = {
  get port() {
    return Number(process.env.PORT ?? 3000);
  },
  // 本機是檔案（file:bulletin.db），正式環境是 Turso 的 libsql:// 網址。
  get databaseUrl() {
    return process.env.DATABASE_URL ?? 'file:bulletin.db';
  },
  // Turso 的存取權杖；本機檔案不需要。
  get databaseAuthToken() {
    return process.env.DATABASE_AUTH_TOKEN || undefined;
  },
  get churchName() {
    return process.env.CHURCH_NAME ?? '教會';
  },
  get liffId() {
    return required('LIFF_ID');
  },
  get lineChannelId() {
    return required('LINE_CHANNEL_ID');
  },
  get lineAccessToken() {
    return required('LINE_CHANNEL_ACCESS_TOKEN');
  },
  get adminToken() {
    return required('ADMIN_TOKEN');
  },
  // Vercel 排程呼叫時帶的權杖。沒設定時排程端點一律拒絕，不是不檢查。
  get cronSecret() {
    return process.env.CRON_SECRET ?? '';
  },
};
