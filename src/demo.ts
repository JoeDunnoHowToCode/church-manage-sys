// 本機展示：用範例資料建一個全新的 demo.db 並啟動伺服器。
// 不讀 .env、不碰正式資料庫，而且只接受本機連線，所以權杖可以固定為 demo。
process.env.ADMIN_TOKEN = 'demo';
process.env.LIFF_ID ??= 'demo';
process.env.LINE_CHANNEL_ID ??= 'demo';
process.env.CHURCH_NAME ??= '範例長老教會';
process.env.SETTINGS_PATH = 'demo-settings.json';

import { createServer } from 'node:http';
import { rmSync } from 'node:fs';
import { openDb } from './db.ts';
import { createApp } from './server.ts';
import { seedSample } from './sample.ts';
import { currentSunday, formatDate } from './week.ts';

const DB_FILE = 'demo.db';
const PORT = Number(process.env.DEMO_PORT ?? 3100);

try {
  rmSync(DB_FILE, { force: true });
  rmSync(process.env.SETTINGS_PATH, { force: true });
} catch {
  console.error(`${DB_FILE} 正被另一個展示程式使用，請先關掉它再重新執行。`);
  process.exit(1);
}

const db = await openDb(DB_FILE);
await seedSample(db, new Date());

createServer(createApp(db)).listen(PORT, '127.0.0.1', () => {
  const sunday = formatDate(currentSunday(new Date()));
  console.log('週報系統展示版已啟動');
  console.log(`幹事後台  http://127.0.0.1:${PORT}/admin?token=demo`);
  console.log(`本週週報  http://127.0.0.1:${PORT}/bulletin/${sunday}?token=demo`);
});
