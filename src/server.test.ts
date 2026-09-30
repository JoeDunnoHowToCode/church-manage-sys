// 伺服器層測試。團契端需要 LINE 驗證，這裡只驗證未帶憑證會被擋下；
// 幹事端與渲染不依賴外部服務，完整測試。
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.LIFF_ID = 'test-liff-id';
process.env.LINE_CHANNEL_ID = 'test-channel';
process.env.CHURCH_NAME = '範例長老教會';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { openDb } from './db.ts';
import { createApp } from './server.ts';
import { addRule, addUnit, ensureWeeks, syncSkeletons, addItem } from './repo.ts';
import { parseDate, rollingWindow } from './week.ts';

const ADMIN = 'test-admin-token';
let server: Server;
let base: string;

before(async () => {
  const db = openDb(':memory:');
  const window = rollingWindow(parseDate('2026-08-02'));
  ensureWeeks(db, window);

  const youth = addUnit(db, '少年團契', 'fellowship');
  addRule(db, {
    unitId: youth,
    category: 'meeting',
    rrule: 'FREQ=WEEKLY;BYDAY=SU',
    anchor: '2026-08-02',
    defaultTime: '12:30',
    defaultPlace: '三樓大教室',
  });
  syncSkeletons(db, window);
  addItem(
    db,
    {
      unitId: youth,
      category: 'church',
      startSunday: '2026-08-02',
      endSunday: '2026-08-30',
      body: '教會後停車場標線已重新劃記',
    },
    null,
  );

  server = createServer(createApp(db));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

after(() => server.close());

const admin = (path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { 'x-admin-token': ADMIN, ...(init.headers ?? {}) } });

test('沒有登入資訊的團契端請求被擋下', async () => {
  const response = await fetch(base + '/api/plan');
  assert.equal(response.status, 401);
});

test('幹事端沒有權杖被擋下', async () => {
  const response = await fetch(base + '/api/admin/review');
  assert.equal(response.status, 401);
});

test('前端設定不外流機密', async () => {
  const body = await (await fetch(base + '/api/config')).json();
  assert.equal(body.liffId, 'test-liff-id');
  assert.equal(Object.hasOwn(body, 'adminToken'), false);
  assert.equal(Object.hasOwn(body, 'lineChannelId'), false);
});

test('審核頁列出未確認單位與當週項目', async () => {
  const body = await (await admin('/api/admin/review?sunday=2026-08-02')).json();
  assert.equal(body.sunday, '2026-08-02');
  assert.deepEqual(body.pending.map((u: { name: string }) => u.name), ['少年團契']);
  assert.equal(body.items.length, 2);
});

test('標記出刊後審核清單清空', async () => {
  await admin('/api/admin/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sunday: '2026-08-09' }),
  });
  const body = await (await admin('/api/admin/review?sunday=2026-08-09')).json();
  assert.equal(body.changed.length, 0);
});

test('週報渲染包含當週內容與佔位提示', async () => {
  const html = await (await admin('/bulletin/2026-08-02')).text();
  assert.match(html, /範例長老教會週報/);
  assert.match(html, /第 31 週/);
  assert.match(html, /少年團契/);
  assert.match(html, /停車場標線/);
  assert.match(html, /此區塊由幹事貼上/);
});

test('渲染會跳脫使用者輸入的標記', async () => {
  const db = openDb(':memory:');
  ensureWeeks(db, rollingWindow(parseDate('2026-08-02')));
  const unit = addUnit(db, '<img src=x onerror=alert(1)>', 'fellowship');
  addItem(
    db,
    { unitId: unit, category: 'church', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '<script>bad()</script>' },
    null,
  );
  const { renderBulletin } = await import('./render.ts');
  const html = renderBulletin(db, '2026-08-02', '教會');
  assert.equal(html.includes('<script>bad()</script>'), false);
  assert.equal(html.includes('onerror=alert(1)'), false);
  assert.match(html, /&lt;script&gt;/);
});

test('匯出的 CSV 可下載且帶檔名', async () => {
  const response = await admin('/export/week.csv?sunday=2026-08-02');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition') ?? '', /bulletin-2026-08-02\.csv/);
  assert.match(await response.text(), /少年團契/);
});

test('未知路徑回 404', async () => {
  assert.equal((await fetch(base + '/nope')).status, 404);
});

test('LIFF 頁面與樣式表能正常送出', async () => {
  const plan = await fetch(base + '/liff/plan');
  assert.equal(plan.status, 200);
  assert.match(plan.headers.get('content-type') ?? '', /text\/html/);
  assert.match(await plan.text(), /liff\/edge\/2\/sdk\.js/);

  // /liff 是 LIFF 的 Endpoint URL，打開 LIFF 連結時載入的就是這一頁。
  const entry = await fetch(base + '/liff');
  assert.equal(entry.status, 200);
  assert.match(await entry.text(), /沒有異動/);

  const confirm = await fetch(base + '/liff/confirm');
  assert.equal(confirm.status, 200);
  assert.match(await confirm.text(), /沒有異動/);

  const css = await fetch(base + '/app.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);

  assert.equal((await fetch(base + '/admin')).status, 200);
});
