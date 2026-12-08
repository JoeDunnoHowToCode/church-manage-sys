// LINE 串接：驗證 LIFF 的 ID token，以及推播催稿訊息。
import { config } from './config.ts';

const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';
const PUSH_URL = 'https://api.line.me/v2/bot/message/push';

export interface LineIdentity {
  userId: string;
  displayName: string | null;
}

// 驗證結果短暫快取，避免每次 API 呼叫都往 LINE 跑一趟。
const verified = new Map<string, { identity: LineIdentity; expiresAt: number }>();
const CACHE_MS = 60_000;

export async function verifyIdToken(idToken: string): Promise<LineIdentity> {
  const cached = verified.get(idToken);
  if (cached && cached.expiresAt > Date.now()) return cached.identity;

  const response = await fetch(VERIFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: config.lineChannelId }),
  });

  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { error_description?: string };
    throw new Error(`ID token 驗證失敗：${detail.error_description ?? response.status}`);
  }

  const payload = (await response.json()) as { sub: string; name?: string };
  const identity: LineIdentity = { userId: payload.sub, displayName: payload.name ?? null };
  // 寫入前順手清掉過期的項目，否則快取會隨著伺服器執行時間一直長大。
  for (const [token, entry] of verified) {
    if (entry.expiresAt <= Date.now()) verified.delete(token);
  }
  verified.set(idToken, { identity, expiresAt: Date.now() + CACHE_MS });
  return identity;
}

export function cachedTokenCount(): number {
  return verified.size;
}

// 一次一則短訊。催稿內容遠低於文字訊息的長度上限。
export async function pushText(userId: string, text: string): Promise<void> {
  const response = await fetch(PUSH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.lineAccessToken}`,
    },
    body: JSON.stringify({ to: userId, messages: [{ type: 'text', text }] }),
  });
  if (!response.ok) {
    throw new Error(`推播失敗 ${response.status}：${await response.text()}`);
  }
}
