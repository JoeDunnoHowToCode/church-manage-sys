// HTTP 介面。路由數量少，直接比對 method 與 path，不另外抽路由層。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, loadEnv } from './config.ts';
import { openDb, type Db } from './db.ts';
import { pushText, verifyIdToken, type LineIdentity } from './line.ts';
import * as repo from './repo.ts';
import { bulletinSunday, currentSunday, formatDate, parseDate, rollingWindow, type IsoDate } from './week.ts';
import { dumpJson, weekCsv } from './export.ts';
import { RETENTION_CHOICES, loadSettings, saveSettings } from './settings.ts';
import { SECTIONS, renderBulletin } from './render.ts';
import { runNudge } from './nudge.ts';
import { describeRule } from './skeleton.ts';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = SECTIONS.map((section) => section.category);

// 各欄位的長度上限。畫面上的字數提示更嚴，這裡只擋異常輸入。
const MAX_LENGTH: Record<string, number> = { topic: 40, leader: 40, place: 40, eventTime: 20, body: 400 };

// 團契端建立之後能改的欄位。要改日期或開始週，刪掉重建。
const MEMBER_FIELDS = ['topic', 'leader', 'body', 'eventTime', 'place', 'endSunday'];
const ADMIN_FIELDS = [...MEMBER_FIELDS, 'eventDate', 'startSunday', 'sortOrder'];

const JSON_LIMIT = 256_000;
// 佔位區塊的圖片以 base64 傳送，約比原檔大三分之一。
const PLACEHOLDER_LIMIT = 4_000_000;

// Node 的 type-stripping 只能刪除型別，不能產生程式碼，
// 所以這裡不能用 TypeScript 的 constructor parameter property。
class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Deps {
  verify: (idToken: string) => Promise<LineIdentity>;
  clock: () => Date;
  push: (userId: string, text: string) => Promise<void>;
}

const DEFAULT_DEPS: Deps = { verify: verifyIdToken, clock: () => new Date(), push: pushText };

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function html(res: ServerResponse, body: string): void {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage, limit = JSON_LIMIT): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, '內容過長');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '格式不正確');
  }
}

function optionalText(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (text.length > (MAX_LENGTH[key] ?? 400)) throw new HttpError(400, `「${key}」太長了`);
  return text === '' ? null : text;
}

// 只取允許的欄位，文字欄位的空字串一律存成 null。
function pickFields(body: Record<string, unknown>, allowed: string[]): Record<string, string | number | null> {
  const fields: Record<string, string | number | null> = {};
  for (const key of allowed) {
    if (!(key in body)) continue;
    if (key === 'sortOrder') fields[key] = Number(body[key] ?? 0);
    else if (key === 'startSunday' || key === 'endSunday' || key === 'eventDate') fields[key] = String(body[key]);
    else fields[key] = optionalText(body, key);
  }
  return fields;
}

// 新增項目時共用的欄位整理。聚會刊登在它所屬的那一週，不另外選刊登區間。
function draftFromBody(body: Record<string, unknown>) {
  const category = String(body.category ?? '');
  if (!CATEGORIES.includes(category)) throw new HttpError(400, '分類不正確');

  let startSunday = String(body.startSunday ?? '');
  let endSunday = String(body.endSunday ?? startSunday);
  let eventDate: IsoDate | null = null;

  if (category === 'meeting') {
    eventDate = String(body.eventDate ?? '');
    if (!ISO_DATE.test(eventDate)) throw new HttpError(400, '聚會要填日期');
    startSunday = formatDate(bulletinSunday(parseDate(eventDate)));
    endSunday = startSunday;
  }

  return {
    category,
    startSunday,
    endSunday,
    eventDate,
    eventTime: optionalText(body, 'eventTime'),
    place: optionalText(body, 'place'),
    topic: optionalText(body, 'topic'),
    leader: optionalText(body, 'leader'),
    body: optionalText(body, 'body'),
  };
}

async function assertSchedule(db: Db, startSunday: IsoDate, endSunday: IsoDate): Promise<void> {
  const error = await repo.scheduleError(db, startSunday, endSunday);
  if (error) throw new HttpError(400, error);
}

function requireAdmin(req: IncomingMessage, url: URL): void {
  const header = req.headers['x-admin-token'];
  const token = (Array.isArray(header) ? header[0] : header) ?? url.searchParams.get('token') ?? '';
  if (token !== config.adminToken) throw new HttpError(401, '權杖不正確');
}

function requireCron(req: IncomingMessage): void {
  const secret = config.cronSecret;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) throw new HttpError(401, '權杖不正確');
}

function requireUnit(member: repo.Member): number {
  if (!member.unitId) throw new HttpError(403, '這個帳號沒有綁定團契，請洽幹事');
  return member.unitId;
}

function sundayParam(url: URL, fallback: Date): IsoDate {
  const sunday = url.searchParams.get('sunday') ?? formatDate(currentSunday(fallback));
  if (!ISO_DATE.test(sunday)) throw new HttpError(400, '日期格式不正確');
  return sunday;
}

// name 一律是這個檔案裡寫死的字面值，不接受請求帶進來的路徑。
async function serveStatic(res: ServerResponse, name: string): Promise<void> {
  const extension = name.slice(name.lastIndexOf('.'));
  const body = await readFile(join(PUBLIC_DIR, name));
  res.writeHead(200, { 'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream' });
  res.end(body);
}

export function createApp(db: Db, deps: Deps = DEFAULT_DEPS) {
  async function requireMember(req: IncomingMessage): Promise<repo.Member> {
    const header = req.headers.authorization ?? '';
    const idToken = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!idToken) throw new HttpError(401, '缺少登入資訊');

    let identity;
    try {
      identity = await deps.verify(idToken);
    } catch {
      throw new HttpError(401, '登入已過期，請重新開啟頁面');
    }

    const member = await repo.memberByLineId(db, identity.userId);
    if (!member) {
      // 未綁定的人要看得到自己的 LINE ID，才有辦法拿給幹事登記。
      throw new HttpError(403, `尚未綁定。請將這串代碼交給幹事登記：${identity.userId}`);
    }
    return member;
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const route = `${req.method} ${url.pathname}`;
    const now = deps.clock();

    try {
      // LIFF 頁面只能在 /liff 底下初始化，首頁直接導過去。
      if (route === 'GET /') {
        res.writeHead(302, { Location: '/liff' });
        return void res.end();
      }
      // 填寫頁已併進 /liff，舊網址留著轉址，舊的推播連結和圖文選單照樣能用。
      if (route === 'GET /liff/plan') {
        res.writeHead(302, { Location: '/liff' });
        return void res.end();
      }
      // LIFF 的 Endpoint URL 設為 /liff。liff.init() 只在 Endpoint URL 本身或其下層路徑運作，
      // 所以 LIFF 頁面都放在 /liff 底下。入口是設定頁：本週確認在上，固定聚會與消息在下。
      if (route === 'GET /liff' || route === 'GET /liff/' || route === 'GET /liff/confirm') {
        return await serveStatic(res, 'liff.html');
      }
      if (route === 'GET /liff/preview') return await serveStatic(res, 'preview.html');
      if (route === 'GET /admin') return await serveStatic(res, 'admin.html');
      if (route === 'GET /app.css') return await serveStatic(res, 'app.css');

      // 前端啟動需要的設定，不含機密。
      if (route === 'GET /api/config') {
        return json(res, 200, { liffId: config.liffId, churchName: config.churchName });
      }

      if (route === 'POST /api/session') {
        const member = await requireMember(req);
        const window = rollingWindow(now);
        await repo.refreshWindow(db, window);
        const allowed = repo.allowedCategories(member.unitCategory ?? 'fellowship');
        const weeks = [];
        for (const date of window) {
          const week = await repo.weekRow(db, formatDate(date));
          weeks.push(
            week
              ? {
                  sunday: week.sunday,
                  seq: week.seq,
                  occasion: week.occasion,
                  deadlineAt: week.deadline_at,
                  locked: await repo.isLocked(db, week.sunday, now),
                }
              : null,
          );
        }
        const sunday = formatDate(currentSunday(now));
        return json(res, 200, {
          member,
          currentSunday: sunday,
          confirmation: member.unitId === null ? null : await repo.confirmationFor(db, sunday, member.unitId),
          categories: SECTIONS.filter((section) => allowed.includes(section.category)),
          weeks,
        });
      }

      if (route === 'GET /api/plan') {
        const member = await requireMember(req);
        const unitId = requireUnit(member);
        const window = rollingWindow(now);
        const from = formatDate(window[0]);
        const to = formatDate(window[window.length - 1]);
        const rules = (await repo.activeRules(db))
          .filter((rule) => rule.unitId === unitId)
          .map((rule) => ({
            id: rule.id,
            label: describeRule(rule.rrule),
            defaultTime: rule.defaultTime,
            defaultPlace: rule.defaultPlace,
          }));
        return json(res, 200, { from, to, items: await repo.itemsForUnit(db, unitId, from, to), rules });
      }

      if (route === 'POST /api/item') {
        const member = await requireMember(req);
        const unitId = requireUnit(member);
        const body = await readJsonBody(req);
        const actor: repo.Actor = { memberId: member.id, via: 'member' };
        const id = Number(body.id ?? 0);

        if (id > 0) {
          const existing = await repo.itemById(db, id);
          if (!existing || existing.unitId !== unitId) throw new HttpError(403, '只能修改自己團契的內容');
          // 跨週的消息只要還有沒截稿的週就能改，改的是之後要印的內容。
          if (await repo.isLocked(db, existing.endSunday, now)) {
            throw new HttpError(409, '這則內容刊登的週都已經截稿，要改請洽幹事');
          }
          const fields = pickFields(body, MEMBER_FIELDS);
          if (typeof fields.endSunday === 'string') await assertSchedule(db, existing.startSunday, fields.endSunday);
          await repo.updateItem(db, id, fields, actor);
          return json(res, 200, { id });
        }

        const draft = draftFromBody(body);
        if (!repo.allowedCategories(member.unitCategory ?? 'fellowship').includes(draft.category)) {
          throw new HttpError(403, '本會消息、教界消息與代禱事項由幹事或牧師發布');
        }
        await assertSchedule(db, draft.startSunday, draft.endSunday);
        if (await repo.isLocked(db, draft.startSunday, now)) throw new HttpError(409, '這一週已經截稿，要加請洽幹事');
        return json(res, 201, { id: await repo.addItem(db, { unitId, ...draft }, actor) });
      }

      if (route === 'DELETE /api/item') {
        const member = await requireMember(req);
        const unitId = requireUnit(member);
        const id = Number(url.searchParams.get('id') ?? 0);
        const existing = await repo.itemById(db, id);
        if (existing && existing.unitId !== unitId) throw new HttpError(403, '只能刪除自己團契的內容');
        if (existing && (await repo.isLocked(db, existing.endSunday, now))) {
          throw new HttpError(409, '這則內容刊登的週都已經截稿，要刪請洽幹事');
        }
        if (!(await repo.deleteItem(db, id, unitId))) {
          throw new HttpError(403, '規則產生的場次不能刪除；要暫停，請在主題寫「本週暫停」');
        }
        return json(res, 200, { id });
      }

      if (route === 'POST /api/confirm') {
        const member = await requireMember(req);
        const unitId = requireUnit(member);
        const body = await readJsonBody(req);
        const sunday = String(body.sunday ?? formatDate(currentSunday(now)));
        if (!(await repo.weekRow(db, sunday))) throw new HttpError(400, '找不到這一週');
        await repo.confirmWeek(db, sunday, unitId, member.id);
        return json(res, 200, { sunday, unitId });
      }

      // 團契端的完整週報預覽。佔位區塊只留位置不給內容，那裡可能貼著奉獻名單。
      if (route === 'GET /api/preview') {
        await requireMember(req);
        return html(res, await renderBulletin(db, sundayParam(url, now), config.churchName, { maskPlaceholders: true }));
      }

      // Vercel 排程每週呼叫一次催稿：先補週，再推給本週還沒確認的單位。
      if (route === 'GET /api/cron/nudge') {
        requireCron(req);
        await repo.refreshWindow(db, rollingWindow(now));
        const sunday = formatDate(currentSunday(now));
        return json(res, 200, { sunday, ...(await runNudge(db, sunday, deps.push)) });
      }

      const isAdminRoute =
        url.pathname.startsWith('/api/admin/') ||
        url.pathname.startsWith('/export/') ||
        url.pathname.startsWith('/bulletin/');
      if (isAdminRoute) requireAdmin(req, url);

      if (route === 'GET /api/admin/review') {
        const window = rollingWindow(now);
        await repo.refreshWindow(db, window);
        // 跟補週一樣在進站時做，不另外開排程。
        const settings = await loadSettings(db);
        await repo.pruneSnapshots(db, settings.snapshotRetentionDays, now);
        const sunday = sundayParam(url, now);
        return json(res, 200, {
          sunday,
          week: (await repo.weekRow(db, sunday)) ?? null,
          locked: await repo.isLocked(db, sunday, now),
          changed: await repo.changedSince(db, sunday),
          pending: await repo.pendingUnits(db, sunday),
          items: await repo.itemsForWeek(db, sunday),
          placeholders: await repo.placeholdersForWeek(db, sunday),
          fillRate: { week: await repo.fillRateForWeek(db, sunday), toDate: await repo.fillRateToDate(db) },
          sections: SECTIONS,
          placeholderBlocks: repo.PLACEHOLDERS,
          snapshotRetentionDays: settings.snapshotRetentionDays,
          hasSnapshot: (await repo.snapshotFor(db, sunday)) !== null,
          weeks: window.map(formatDate),
        });
      }

      if (route === 'GET /api/admin/units') {
        return json(res, 200, { units: await repo.listUnits(db), members: await repo.listMembers(db) });
      }

      if (route === 'POST /api/admin/unit') {
        const body = await readJsonBody(req);
        const name = String(body.name ?? '').trim();
        if (!name) throw new HttpError(400, '單位名稱不能空白');
        const category = String(body.category ?? 'fellowship');
        if (!['fellowship', 'ministry', 'church'].includes(category)) throw new HttpError(400, '單位分類不正確');
        return json(res, 201, { id: await repo.addUnit(db, name, category as repo.Unit['category']) });
      }

      if (route === 'POST /api/admin/member') {
        const body = await readJsonBody(req);
        const lineUserId = String(body.lineUserId ?? '').trim();
        if (!lineUserId.startsWith('U')) throw new HttpError(400, 'LINE 代碼應該是 U 開頭的一串字');
        const role = String(body.role ?? 'contributor');
        if (!['contributor', 'secretary', 'pastor'].includes(role)) throw new HttpError(400, '角色不正確');
        const id = await repo.addMember(
          db,
          lineUserId,
          String(body.displayName ?? '').trim(),
          body.unitId ? Number(body.unitId) : null,
          role as repo.Member['role'],
        );
        return json(res, 201, { id });
      }

      if (route === 'POST /api/admin/unit/deactivate') {
        const body = await readJsonBody(req);
        const removed = await repo.deactivateUnit(db, Number(body.id), now);
        if (removed === null) throw new HttpError(404, '找不到這個單位');
        return json(res, 200, { id: body.id, removed });
      }

      if (route === 'POST /api/admin/member/deactivate') {
        const body = await readJsonBody(req);
        if (!(await repo.deactivateMember(db, Number(body.id)))) throw new HttpError(404, '找不到這位成員');
        return json(res, 200, { id: body.id });
      }

      if (route === 'POST /api/admin/rule') {
        const body = await readJsonBody(req);
        const anchor = String(body.anchor ?? '');
        if (!ISO_DATE.test(anchor)) throw new HttpError(400, '請選起算日');
        const editId = Number(body.id ?? 0);
        if (editId > 0) {
          const result = await repo.updateRule(
            db,
            editId,
            {
              rrule: String(body.rrule),
              anchor,
              defaultTime: optionalText(body, 'defaultTime'),
              defaultPlace: optionalText(body, 'defaultPlace'),
            },
            rollingWindow(now),
            now,
          );
          if (!result) throw new HttpError(404, '找不到這條規則');
          return json(res, 200, { id: editId, ...result });
        }
        const id = await repo.addRule(db, {
          unitId: Number(body.unitId),
          category: 'meeting',
          rrule: String(body.rrule),
          anchor,
          defaultTime: optionalText(body, 'defaultTime'),
          defaultPlace: optionalText(body, 'defaultPlace'),
        });
        return json(res, 201, { id, skeletonsAdded: await repo.syncSkeletons(db, rollingWindow(now)) });
      }

      if (route === 'GET /api/admin/rules') {
        return json(res, 200, { rules: await repo.activeRules(db) });
      }

      if (route === 'POST /api/admin/rule/deactivate') {
        const body = await readJsonBody(req);
        const removed = await repo.deactivateRule(db, Number(body.id), now);
        if (removed === null) throw new HttpError(404, '找不到這條規則');
        return json(res, 200, { id: body.id, removed });
      }

      if (route === 'POST /api/admin/sync') {
        const window = rollingWindow(now);
        return json(res, 200, {
          weeksAdded: await repo.ensureWeeks(db, window),
          occasionsApplied: await repo.applyOccasions(db, window),
          skeletonsAdded: await repo.syncSkeletons(db, window),
        });
      }

      if (route === 'POST /api/admin/item') {
        const body = await readJsonBody(req);
        const id = Number(body.id ?? 0);

        if (id > 0) {
          const existing = await repo.itemById(db, id);
          if (!existing) throw new HttpError(404, '找不到這個項目');
          const fields = pickFields(body, ADMIN_FIELDS);
          await assertSchedule(
            db,
            typeof fields.startSunday === 'string' ? fields.startSunday : existing.startSunday,
            typeof fields.endSunday === 'string' ? fields.endSunday : existing.endSunday,
          );
          await repo.updateItem(db, id, fields, repo.ADMIN);
          return json(res, 200, { id });
        }

        const unitId = Number(body.unitId ?? 0);
        if (!(await repo.unitById(db, unitId))) throw new HttpError(400, '請選單位');
        const draft = draftFromBody(body);
        await assertSchedule(db, draft.startSunday, draft.endSunday);
        return json(res, 201, { id: await repo.addItem(db, { unitId, ...draft }, repo.ADMIN) });
      }

      if (route === 'DELETE /api/admin/item') {
        const id = Number(url.searchParams.get('id') ?? 0);
        if (!(await repo.deleteItem(db, id))) {
          throw new HttpError(403, '規則產生的場次不能刪除；要暫停，請在主題寫「本週暫停」');
        }
        return json(res, 200, { id });
      }

      if (route === 'POST /api/admin/placeholder') {
        const body = await readJsonBody(req, PLACEHOLDER_LIMIT);
        const error = await repo.setPlaceholder(db, String(body.sunday ?? ''), String(body.block ?? ''), {
          text: body.text === undefined || body.text === null ? null : String(body.text),
          image: body.image ? String(body.image) : null,
        });
        if (error) throw new HttpError(400, error);
        return json(res, 200, { sunday: body.sunday, block: body.block });
      }

      if (route === 'POST /api/admin/setting/snapshot-retention') {
        const body = await readJsonBody(req);
        const days = Number(body.days);
        if (!RETENTION_CHOICES.includes(days)) throw new HttpError(400, '保留期限只能是永不刪除、90、30 或 7 天');
        await saveSettings(db, { snapshotRetentionDays: days });
        return json(res, 200, { snapshotRetentionDays: days });
      }

      if (route === 'POST /api/admin/reopen') {
        const body = await readJsonBody(req);
        const error = await repo.reopenWeek(db, String(body.sunday ?? ''), String(body.deadlineAt ?? ''));
        if (error) throw new HttpError(400, error);
        return json(res, 200, { sunday: body.sunday, deadlineAt: body.deadlineAt });
      }

      if (route === 'POST /api/admin/occasion') {
        const body = await readJsonBody(req);
        if (!(await repo.setOccasion(db, String(body.sunday), String(body.name)))) {
          throw new HttpError(404, '找不到這一週');
        }
        return json(res, 200, { sunday: body.sunday });
      }

      if (route === 'POST /api/admin/generate') {
        const body = await readJsonBody(req);
        const sunday = String(body.sunday ?? formatDate(currentSunday(now)));
        if (!(await repo.markGenerated(db, sunday))) throw new HttpError(404, '找不到這一週');
        await repo.saveSnapshot(db, sunday, await renderBulletin(db, sunday, config.churchName));
        return json(res, 200, { sunday });
      }

      const printed = /^\/bulletin\/(\d{4}-\d{2}-\d{2})\/printed$/.exec(url.pathname);
      if (req.method === 'GET' && printed) {
        const snapshot = await repo.snapshotFor(db, printed[1]);
        if (snapshot === null) throw new HttpError(404, '這一週沒有出刊版本');
        return html(res, snapshot);
      }

      if (req.method === 'GET' && url.pathname.startsWith('/bulletin/')) {
        const sunday = url.pathname.slice('/bulletin/'.length);
        if (!ISO_DATE.test(sunday)) throw new HttpError(400, '日期格式不正確');
        return html(res, await renderBulletin(db, sunday, config.churchName));
      }

      if (route === 'GET /export/week.csv') {
        const sunday = sundayParam(url, now);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="bulletin-${sunday}.csv"`,
        });
        res.end(await weekCsv(db, sunday));
        return;
      }

      if (route === 'GET /export/dump.json') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="bulletin-dump.json"',
        });
        res.end(await dumpJson(db));
        return;
      }

      throw new HttpError(404, '找不到這個位置');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      json(res, status, { error: error instanceof Error ? error.message : '伺服器錯誤' });
    }
  };
}

export async function start(): Promise<void> {
  loadEnv();
  const db = await openDb(config.databaseUrl, undefined, config.databaseAuthToken);
  await loadSettings(db); // 設定壞掉時在啟動當下就停，不要等到幹事打開後台
  await repo.refreshWindow(db, rollingWindow(new Date()));
  createServer(createApp(db)).listen(config.port, () => {
    console.log(`週報系統啟動於 http://localhost:${config.port}`);
  });
}

if (import.meta.filename === process.argv[1]) await start();
