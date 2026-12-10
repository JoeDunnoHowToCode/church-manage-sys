// Vercel 的進入點：vercel.json 把所有路徑都轉到這裡，路由沿用 src/server.ts。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/server.ts';

// 同一個執行個體的後續請求共用同一條連線。第一個請求才連線；連不上就清掉，下一個請求再試。
let app: Promise<ReturnType<typeof createApp>> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  app ??= openDb(config.databaseUrl, undefined, config.databaseAuthToken).then((db) => createApp(db));
  try {
    await (await app)(req, res);
  } catch (error) {
    app = undefined;
    throw error;
  }
}
