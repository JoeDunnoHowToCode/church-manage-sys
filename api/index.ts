// Vercel 的進入點（空殼，下一步實作）。
import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.statusCode = 501;
  res.end();
}
