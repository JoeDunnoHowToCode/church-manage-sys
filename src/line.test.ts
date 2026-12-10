// LINE 串接測試。對外的 fetch 換成假的回應，時間用 mock timers 控制。
process.env.LINE_CHANNEL_ID = 'test-channel';

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cachedTokenCount, verifyIdToken } from './line.ts';

test('寫入驗證快取時，會清掉已過期的項目', async () => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const token = new URLSearchParams(String(init.body)).get('id_token');
    return new Response(JSON.stringify({ sub: `U-${token}` }), { status: 200 });
  });
  try {
    await verifyIdToken('first');
    mock.timers.tick(61_000);

    await verifyIdToken('second');

    assert.equal(cachedTokenCount(), 1);
  } finally {
    mock.restoreAll();
    mock.timers.reset();
  }
});
