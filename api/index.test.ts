// Vercel 進入點：所有路徑都轉到這個函式，路由沿用 src/server.ts。
process.env.DATABASE_URL = ':memory:';

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import handler from './index.ts';

const server = createServer(handler);
await new Promise<void>((resolve) => server.listen(0, resolve));
const address = server.address();
const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
after(() => server.close());

test('進入點用 server.ts 的路由處理請求：首頁導向 LIFF 入口', async () => {
  const response = await fetch(base + '/', { redirect: 'manual' });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/liff');
});
