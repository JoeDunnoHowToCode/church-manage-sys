// 本機展示：用範例資料建一個全新的 demo.db 並啟動伺服器。
// 不讀 .env、不碰正式資料庫，而且只接受本機連線，所以權杖可以固定為 demo。
process.env.ADMIN_TOKEN = 'demo';
process.env.LIFF_ID ??= 'demo';
process.env.LINE_CHANNEL_ID ??= 'demo';
process.env.CHURCH_NAME ??= '範例長老教會';

import { createServer } from 'node:http';
import { rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { openDb } from './db.ts';
import { createApp } from './server.ts';
import { seedSample } from './sample.ts';
import { addMember, listUnits } from './repo.ts';
import { currentSunday, formatDate } from './week.ts';

const DB_FILE = 'demo.db';
const PORT = Number(process.env.DEMO_PORT ?? 3100);

try {
  rmSync(DB_FILE, { force: true });
} catch {
  console.error(`${DB_FILE} 正被另一個展示程式使用，請先關掉它再重新執行。`);
  process.exit(1);
}

const db = await openDb(DB_FILE);
await seedSample(db, new Date());

// 團契端頁面要在 LINE 裡才登得進去。展示版把 LINE SDK 換成假的，
// 固定以少年團契的一位同工登入，正式頁面不加任何展示用的判斷。
const DEMO_USER = 'Udemo';
const youth = (await listUnits(db)).find((unit) => unit.name === '少年團契');
await addMember(db, DEMO_USER, '少年團契同工', youth?.id ?? null, 'contributor');

const SDK_TAG = /<script[^>]*liff\/edge\/2\/sdk\.js[^>]*><\/script>/;
const FAKE_LIFF = `<script>window.liff = {
  init: async () => {}, isLoggedIn: () => true, login() {}, getIDToken: () => '${DEMO_USER}',
};</script>`;
const LIFF_PAGES: Record<string, string> = {
  '/liff': 'liff.html',
  '/liff/': 'liff.html',
  '/liff/confirm': 'liff.html',
  '/liff/preview': 'preview.html',
};

const app = createApp(db, {
  verify: async (token) => {
    if (token !== DEMO_USER) throw new Error('展示版只接受展示用的登入');
    return { userId: DEMO_USER, displayName: '少年團契同工' };
  },
  clock: () => new Date(),
  // 展示版不推播。
  push: async () => {},
});

createServer(async (req, res) => {
  const page = req.method === 'GET' ? LIFF_PAGES[new URL(req.url ?? '/', 'http://demo').pathname] : undefined;
  if (!page) return app(req, res);
  const html = await readFile(new URL(`../public/${page}`, import.meta.url), 'utf8');
  if (!SDK_TAG.test(html)) throw new Error(`${page} 找不到 LINE SDK 的 <script>，假 SDK 換不上去`);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html.replace(SDK_TAG, FAKE_LIFF));
}).listen(PORT, '127.0.0.1', () => {
  const sunday = formatDate(currentSunday(new Date()));
  console.log('週報系統展示版已啟動');
  console.log(`幹事後台  http://127.0.0.1:${PORT}/admin?token=demo`);
  console.log(`團契設定  http://127.0.0.1:${PORT}/liff（以少年團契同工登入）`);
  console.log(`本週週報  http://127.0.0.1:${PORT}/bulletin/${sunday}?token=demo`);
});
