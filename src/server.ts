// HTTP 介面。路由數量少，直接比對 method 與 path，不另外抽路由層。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, loadEnv } from './config.ts';
import { openDb, type Db } from './db.ts';
import { verifyIdToken } from './line.ts';
import * as repo from './repo.ts';
import { currentSunday, formatDate, rollingWindow } from './week.ts';
import { dumpJson, weekCsv } from './export.ts';
import { renderBulletin } from './render.ts';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

// Node 的 type-stripping 只能刪除型別，不能產生程式碼，
// 所以這裡不能用 TypeScript 的 constructor parameter property。
class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 256_000) throw new HttpError(413, '內容過長');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '格式不正確');
  }
}

async function requireMember(db: Db, req: IncomingMessage): Promise<repo.Member> {
  const header = req.headers.authorization ?? '';
  const idToken = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!idToken) throw new HttpError(401, '缺少登入資訊');

  let identity;
  try {
    identity = await verifyIdToken(idToken);
  } catch {
    throw new HttpError(401, '登入已過期，請重新開啟頁面');
  }

  const member = repo.memberByLineId(db, identity.userId);
  if (!member) {
    // 未綁定的人要看得到自己的 LINE ID，才有辦法拿給幹事登記。
    throw new HttpError(403, `尚未綁定。請將這串代碼交給幹事登記：${identity.userId}`);
  }
  return member;
}

function requireAdmin(req: IncomingMessage, url: URL): void {
  const header = req.headers['x-admin-token'];
  const token = (Array.isArray(header) ? header[0] : header) ?? url.searchParams.get('token') ?? '';
  if (token !== config.adminToken) throw new HttpError(401, '權杖不正確');
}

function requireUnit(member: repo.Member): number {
  if (!member.unitId) throw new HttpError(403, '這個帳號沒有綁定團契，請洽幹事');
  return member.unitId;
}

// name 一律是這個檔案裡寫死的字面值，不接受請求帶進來的路徑。
async function serveStatic(res: ServerResponse, name: string): Promise<void> {
  const extension = name.slice(name.lastIndexOf('.'));
  const body = await readFile(join(PUBLIC_DIR, name));
  res.writeHead(200, { 'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream' });
  res.end(body);
}

export function createApp(db: Db) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const route = `${req.method} ${url.pathname}`;

    try {
      if (route === 'GET /' || route === 'GET /liff/plan') return await serveStatic(res, 'plan.html');
      // LIFF 的 Endpoint URL 設為 /liff。liff.init() 只在 Endpoint URL 本身或其下層路徑運作，
      // 所以 LIFF 頁面都放在 /liff 底下，入口就是確認頁。
      if (route === 'GET /liff' || route === 'GET /liff/' || route === 'GET /liff/confirm') {
        return await serveStatic(res, 'confirm.html');
      }
      if (route === 'GET /admin') return await serveStatic(res, 'admin.html');
      if (route === 'GET /app.css') return await serveStatic(res, 'app.css');

      // 前端啟動需要的設定，不含機密。
      if (route === 'GET /api/config') {
        return json(res, 200, { liffId: config.liffId, churchName: config.churchName });
      }

      if (route === 'POST /api/session') {
        const member = await requireMember(db, req);
        const window = rollingWindow(new Date());
        return json(res, 200, {
          member,
          currentSunday: formatDate(currentSunday(new Date())),
          weeks: window.map((sunday) => repo.weekRow(db, formatDate(sunday)) ?? null),
        });
      }

      if (route === 'GET /api/plan') {
        const member = await requireMember(db, req);
        const unitId = requireUnit(member);
        const window = rollingWindow(new Date());
        const from = formatDate(window[0]);
        const to = formatDate(window[window.length - 1]);
        return json(res, 200, { from, to, items: repo.itemsForUnit(db, unitId, from, to) });
      }

      if (route === 'POST /api/item') {
        const member = await requireMember(db, req);
        const unitId = requireUnit(member);
        const body = await readJsonBody(req);
        const id = Number(body.id ?? 0);

        if (id > 0) {
          const existing = repo
            .itemsForUnit(db, unitId, '0000-01-01', '9999-12-31')
            .find((item) => item.id === id);
          if (!existing) throw new HttpError(403, '只能修改自己團契的內容');
          if (repo.isLocked(db, existing.startSunday)) {
            throw new HttpError(409, '這一週已截稿，請洽幹事');
          }
          repo.updateItem(db, id, body as never, member.id);
          return json(res, 200, { id });
        }

        const startSunday = String(body.startSunday ?? '');
        if (repo.isLocked(db, startSunday)) throw new HttpError(409, '這一週已截稿，請洽幹事');
        const created = repo.addItem(
          db,
          {
            unitId,
            category: String(body.category ?? 'fellowship'),
            startSunday,
            endSunday: String(body.endSunday ?? startSunday),
            eventDate: (body.eventDate as string) ?? null,
            eventTime: (body.eventTime as string) ?? null,
            place: (body.place as string) ?? null,
            topic: (body.topic as string) ?? null,
            leader: (body.leader as string) ?? null,
            body: (body.body as string) ?? null,
          },
          member.id,
        );
        return json(res, 201, { id: created });
      }

      if (route === 'DELETE /api/item') {
        const member = await requireMember(db, req);
        const unitId = requireUnit(member);
        const id = Number(url.searchParams.get('id') ?? 0);
        if (!repo.deleteItem(db, id, unitId)) {
          throw new HttpError(403, '規則產生的場次不能刪除，改內容即可');
        }
        return json(res, 200, { id });
      }

      if (route === 'POST /api/confirm') {
        const member = await requireMember(db, req);
        const unitId = requireUnit(member);
        const body = await readJsonBody(req);
        const sunday = String(body.sunday ?? formatDate(currentSunday(new Date())));
        repo.confirmWeek(db, sunday, unitId, member.id);
        return json(res, 200, { sunday, unitId });
      }

      const isAdminRoute =
        url.pathname.startsWith('/api/admin/') ||
        url.pathname.startsWith('/export/') ||
        url.pathname.startsWith('/bulletin/');
      if (isAdminRoute) requireAdmin(req, url);

      if (route === 'GET /api/admin/review') {
        const sunday = url.searchParams.get('sunday') ?? formatDate(currentSunday(new Date()));
        return json(res, 200, {
          sunday,
          week: repo.weekRow(db, sunday) ?? null,
          changed: repo.changedSince(db, sunday),
          pending: repo.pendingUnits(db, sunday),
          items: repo.itemsForWeek(db, sunday),
        });
      }

      if (route === 'GET /api/admin/units') {
        return json(res, 200, { units: repo.listUnits(db), members: repo.listMembers(db) });
      }

      if (route === 'POST /api/admin/unit') {
        const body = await readJsonBody(req);
        const id = repo.addUnit(db, String(body.name), (body.category as never) ?? 'fellowship');
        return json(res, 201, { id });
      }

      if (route === 'POST /api/admin/member') {
        const body = await readJsonBody(req);
        const id = repo.addMember(
          db,
          String(body.lineUserId ?? '').trim(),
          String(body.displayName ?? '').trim(),
          body.unitId ? Number(body.unitId) : null,
          (body.role as never) ?? 'contributor',
        );
        return json(res, 201, { id });
      }

      if (route === 'POST /api/admin/rule') {
        const body = await readJsonBody(req);
        const id = repo.addRule(db, {
          unitId: Number(body.unitId),
          category: String(body.category ?? 'meeting'),
          rrule: String(body.rrule),
          anchor: String(body.anchor),
          defaultTime: (body.defaultTime as string) ?? null,
          defaultPlace: (body.defaultPlace as string) ?? null,
        });
        return json(res, 201, {
          id,
          skeletonsAdded: repo.syncSkeletons(db, rollingWindow(new Date())),
        });
      }

      if (route === 'POST /api/admin/sync') {
        const window = rollingWindow(new Date());
        return json(res, 200, {
          weeksAdded: repo.ensureWeeks(db, window),
          occasionsApplied: repo.applyOccasions(db, window),
          skeletonsAdded: repo.syncSkeletons(db, window),
        });
      }

      if (route === 'POST /api/admin/occasion') {
        const body = await readJsonBody(req);
        repo.setOccasion(db, String(body.sunday), String(body.name));
        return json(res, 200, { sunday: body.sunday });
      }

      if (route === 'POST /api/admin/generate') {
        const body = await readJsonBody(req);
        const sunday = String(body.sunday ?? formatDate(currentSunday(new Date())));
        repo.markGenerated(db, sunday);
        return json(res, 200, { sunday });
      }

      if (req.method === 'GET' && url.pathname.startsWith('/bulletin/')) {
        const sunday = url.pathname.slice('/bulletin/'.length);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(renderBulletin(db, sunday, config.churchName));
      }

      if (route === 'GET /export/week.csv') {
        const sunday = url.searchParams.get('sunday') ?? formatDate(currentSunday(new Date()));
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="bulletin-${sunday}.csv"`,
        });
        return res.end(weekCsv(db, sunday));
      }

      if (route === 'GET /export/dump.json') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="bulletin-dump.json"',
        });
        return res.end(dumpJson(db));
      }

      throw new HttpError(404, '找不到這個位置');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      json(res, status, { error: error instanceof Error ? error.message : '伺服器錯誤' });
    }
  };
}

export function start(): void {
  loadEnv();
  const db = openDb(config.dbPath);
  const window = rollingWindow(new Date());
  repo.ensureWeeks(db, window);
  repo.applyOccasions(db, window);
  repo.syncSkeletons(db, window);
  createServer(createApp(db)).listen(config.port, () => {
    console.log(`週報系統啟動於 http://localhost:${config.port}`);
  });
}

if (import.meta.filename === process.argv[1]) start();
