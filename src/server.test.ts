// 伺服器層測試。LINE 驗證與時鐘都換成可控的版本，團契端與幹事端的規則都實際走一遍。
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.LIFF_ID = 'test-liff-id';
process.env.LINE_CHANNEL_ID = 'test-channel';
process.env.CHURCH_NAME = '範例長老教會';
process.env.CRON_SECRET = 'test-cron-secret';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { openDb, type Db } from './db.ts';
import { createApp } from './server.ts';
import { ADMIN, addItem, addMember, addRule, addUnit, itemById, itemsForWeek, refreshWindow } from './repo.ts';
import { parseDate, rollingWindow } from './week.ts';
import { renderBulletin } from './render.ts';
import { loadSettings } from './settings.ts';
import { nudgeTargets } from './nudge.ts';

const ADMIN_TOKEN = 'test-admin-token';

// 2026-07-31（五）08:00 台灣時間：正在編 8/02 這份週報，距離 18:00 截稿還有十小時。
const BEFORE_DEADLINE = new Date('2026-07-31T00:00:00Z');
// 同一天 18:30 台灣時間，已過截稿。
const AFTER_DEADLINE = new Date('2026-07-31T10:30:00Z');

let clock = BEFORE_DEADLINE;
let db: Db;
let server: Server;
let base: string;
let youth: number;
let church: number;
// 推播換成記錄下來，不會真的送到 LINE。
const pushed: string[] = [];

before(async () => {
  db = await openDb(':memory:');
  await refreshWindow(db, rollingWindow(BEFORE_DEADLINE));

  youth = await addUnit(db, '少年團契', 'fellowship');
  church = await addUnit(db, '教會', 'church');
  await addMember(db, 'Uyouth', '少年同工', youth, 'contributor');
  await addMember(db, 'Uchurch', '教會幹事', church, 'secretary');
  await addMember(db, 'Unounit', '尚未分組', null, 'contributor');

  await addRule(db, {
    unitId: youth,
    category: 'meeting',
    rrule: 'FREQ=WEEKLY;BYDAY=SU',
    anchor: '2026-08-02',
    defaultTime: '12:30',
    defaultPlace: '三樓大教室',
  });
  await refreshWindow(db, rollingWindow(BEFORE_DEADLINE));
  await addItem(
    db,
    { unitId: church, category: 'church', startSunday: '2026-08-02', endSunday: '2026-08-30', body: '教會後停車場標線已重新劃記' },
    ADMIN,
  );

  const verify = async (token: string) => {
    if (token === 'expired') throw new Error('expired');
    return { userId: token, displayName: null };
  };
  const push = async (userId: string) => {
    pushed.push(userId);
  };
  server = createServer(createApp(db, { verify, clock: () => clock, push }));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

after(() => server.close());

const admin = (path: string, init: RequestInit = {}) =>
  fetch(base + path, { ...init, headers: { 'x-admin-token': ADMIN_TOKEN, ...(init.headers ?? {}) } });

const asMember = (userId: string, path: string, init: RequestInit = {}) =>
  fetch(base + path, {
    ...init,
    headers: { Authorization: `Bearer ${userId}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

async function withClock<T>(at: Date, run: () => Promise<T>): Promise<T> {
  clock = at;
  try {
    return await run();
  } finally {
    clock = BEFORE_DEADLINE;
  }
}

test('沒有登入資訊的團契端請求被擋下', async () => {
  assert.equal((await fetch(base + '/api/plan')).status, 401);
  assert.equal((await asMember('expired', '/api/plan')).status, 401);
});

test('未綁定的人看得到自己的 LINE 代碼，才能拿給幹事登記', async () => {
  const response = await asMember('Ustranger', '/api/session', { method: 'POST' });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /Ustranger/);
});

test('團契只看得到自己能發的分類', async () => {
  const youthSession = await (await asMember('Uyouth', '/api/session', { method: 'POST' })).json();
  assert.deepEqual(
    youthSession.categories.map((c: { category: string }) => c.category),
    ['meeting', 'fellowship'],
  );
  assert.equal(youthSession.currentSunday, '2026-08-02');
  assert.equal(youthSession.weeks[0].locked, false);

  const churchSession = await (await asMember('Uchurch', '/api/session', { method: 'POST' })).json();
  assert.equal(churchSession.categories.length, 5);
});

test('團契不能發本會消息', async () => {
  const response = await asMember(
    'Uyouth',
    '/api/item',
    post({ category: 'church', startSunday: '2026-08-02', body: '想發本會消息' }),
  );
  assert.equal(response.status, 403);
});

test('跨週的團契消息在區間內每一週都會出現', async () => {
  const response = await asMember(
    'Uyouth',
    '/api/item',
    post({ category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-16', body: '暑期營隊開始報名' }),
  );
  assert.equal(response.status, 201);
  for (const sunday of ['2026-08-02', '2026-08-09', '2026-08-16']) {
    assert.equal((await itemsForWeek(db, sunday)).some((item) => item.body === '暑期營隊開始報名'), true, sunday);
  }
  assert.equal((await itemsForWeek(db, '2026-08-23')).some((item) => item.body === '暑期營隊開始報名'), false);
});

test('臨時聚會依日期自動歸入那一週的週報', async () => {
  const response = await asMember(
    'Uyouth',
    '/api/item',
    post({ category: 'meeting', eventDate: '2026-08-05', eventTime: '19:30', topic: '禱告會' }),
  );
  const { id } = await response.json();
  assert.equal((await itemById(db, id))!.startSunday, '2026-08-02');
});

test('刊登區間超出可排程範圍時說明原因', async () => {
  const response = await asMember(
    'Uyouth',
    '/api/item',
    post({ category: 'fellowship', startSunday: '2026-08-02', endSunday: '2027-06-06', body: '太久了' }),
  );
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /範圍/);
});

test('截稿後不能改當週內容，但還沒截稿的週可以', async () => {
  const thisWeek = (await itemsForWeek(db, '2026-08-02')).find((item) => item.unitName === '少年團契' && item.ruleId);
  const multiWeek = (await itemsForWeek(db, '2026-08-02')).find((item) => item.body === '暑期營隊開始報名');
  assert.ok(thisWeek && multiWeek);

  await withClock(AFTER_DEADLINE, async () => {
    const locked = await asMember('Uyouth', '/api/item', post({ id: thisWeek.id, topic: '來不及了' }));
    assert.equal(locked.status, 409);

    const stillOpen = await asMember('Uyouth', '/api/item', post({ id: multiWeek.id, body: '暑期營隊報名延長' }));
    assert.equal(stillOpen.status, 200);

    const late = await asMember(
      'Uyouth',
      '/api/item',
      post({ category: 'fellowship', startSunday: '2026-08-02', body: '截稿後才想到' }),
    );
    assert.equal(late.status, 409);
  });
});

test('不能改別的團契的內容', async () => {
  const churchItem = (await itemsForWeek(db, '2026-08-02')).find((item) => item.category === 'church');
  const response = await asMember('Uyouth', '/api/item', post({ id: churchItem!.id, body: '偷改' }));
  assert.equal(response.status, 403);
});

test('沒有綁定單位的人不能填內容', async () => {
  assert.equal((await asMember('Unounit', '/api/plan')).status, 403);
});

test('規則產生的場次不能刪除', async () => {
  const skeleton = (await itemsForWeek(db, '2026-08-09')).find((item) => item.ruleId);
  assert.equal((await asMember('Uyouth', `/api/item?id=${skeleton!.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await admin(`/api/admin/item?id=${skeleton!.id}`, { method: 'DELETE' })).status, 403);
});

test('幹事端沒有權杖被擋下', async () => {
  assert.equal((await fetch(base + '/api/admin/review')).status, 401);
});

test('前端設定不外流機密', async () => {
  const body = await (await fetch(base + '/api/config')).json();
  assert.equal(body.liffId, 'test-liff-id');
  assert.equal(Object.hasOwn(body, 'adminToken'), false);
  assert.equal(Object.hasOwn(body, 'lineChannelId'), false);
});

test('審核頁列出未確認單位、當週項目與代填率', async () => {
  const body = await (await admin('/api/admin/review?sunday=2026-08-09')).json();
  assert.equal(body.sunday, '2026-08-09');
  assert.deepEqual(body.pending.map((u: { name: string }) => u.name), ['少年團契']);
  assert.equal(body.items.some((item: { body: string }) => item.body === '教會後停車場標線已重新劃記'), true);
  assert.equal(body.weeks.length, 13);
  assert.ok('week' in body.fillRate && 'toDate' in body.fillRate);
});

test('幹事可以新增本會消息，並修改任何單位的內容', async () => {
  const created = await admin(
    '/api/admin/item',
    post({ unitId: church, category: 'prayer', startSunday: '2026-08-09', endSunday: '2026-08-23', body: '為教堂整修工程代禱' }),
  );
  assert.equal(created.status, 201);

  const youthItem = (await itemsForWeek(db, '2026-08-09')).find((item) => item.unitName === '少年團契' && item.ruleId);
  const edited = await admin('/api/admin/item', post({ id: youthItem!.id, topic: '幹事代填的主題' }));
  assert.equal(edited.status, 200);
  assert.equal((await itemById(db, youthItem!.id))!.filledVia, 'admin');
});

test('標記出刊後團契不能再改，幹事重新開放後又可以', async () => {
  const skeleton = (await itemsForWeek(db, '2026-08-16')).find((item) => item.ruleId)!;
  await admin('/api/admin/generate', post({ sunday: '2026-08-16' }));
  assert.equal((await asMember('Uyouth', '/api/item', post({ id: skeleton.id, topic: '出刊後' }))).status, 409);

  await admin('/api/admin/reopen', post({ sunday: '2026-08-16', deadlineAt: '2026-08-14T18:00' }));
  assert.equal((await asMember('Uyouth', '/api/item', post({ id: skeleton.id, topic: '重新開放後' }))).status, 200);
});

test('幹事貼上的佔位內容出現在週報上，團契的預覽則看不到', async () => {
  await admin('/api/admin/placeholder', post({ sunday: '2026-08-02', block: 'finance', text: '感謝奉獻：共 12 人' }));
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  await admin('/api/admin/placeholder', post({ sunday: '2026-08-02', block: 'roster', image: png }));

  const printed = await (await admin('/bulletin/2026-08-02')).text();
  assert.match(printed, /感謝奉獻：共 12 人/);
  assert.equal(printed.includes(png), true);

  const preview = await (await asMember('Uyouth', '/api/preview?sunday=2026-08-02')).text();
  assert.equal(preview.includes('感謝奉獻'), false);
  assert.equal(preview.includes(png), false);
  assert.match(preview, /停車場標線/);
});

test('佔位區塊拒絕非圖片的 data URL', async () => {
  const response = await admin(
    '/api/admin/placeholder',
    post({ sunday: '2026-08-02', block: 'finance', image: 'data:text/html;base64,PHNjcmlwdD4=' }),
  );
  assert.equal(response.status, 400);
});

test('週報渲染包含當週內容與佔位提示', async () => {
  const html = await (await admin('/bulletin/2026-08-09')).text();
  assert.match(html, /範例長老教會週報/);
  assert.match(html, /第 32 週/);
  assert.match(html, /少年團契/);
  assert.match(html, /停車場標線/);
  assert.match(html, /此區塊由幹事貼上/);
});

test('渲染會跳脫使用者輸入的標記', async () => {
  const scratch = await openDb(':memory:');
  await refreshWindow(scratch, rollingWindow(parseDate('2026-08-02')));
  const unit = await addUnit(scratch, '<img src=x onerror=alert(1)>', 'fellowship');
  await addItem(
    scratch,
    { unitId: unit, category: 'church', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '<script>bad()</script>' },
    ADMIN,
  );
  const html = await renderBulletin(scratch, '2026-08-02', '教會');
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
  // /liff 是 LIFF 的 Endpoint URL，打開 LIFF 連結時載入的就是這一頁。
  const entry = await fetch(base + '/liff');
  assert.equal(entry.status, 200);
  assert.match(await entry.text(), /沒有異動/);

  for (const path of ['/liff/confirm', '/liff/preview', '/admin']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/, path);
  }

  const css = await fetch(base + '/app.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);
});

test('台灣週一清晨開啟頁面時，編製中的主日是下一個主日', async () => {
  clock = new Date('2026-08-02T23:59:00Z'); // 台灣 8/03（一）07:59
  try {
    const session = await (await asMember('Uyouth', '/api/session', { method: 'POST' })).json();
    assert.equal(session.currentSunday, '2026-08-09');
  } finally {
    clock = BEFORE_DEADLINE;
  }
});

test('確認不存在的週回 400，不是 500', async () => {
  const response = await asMember('Uyouth', '/api/confirm', post({ sunday: '2099-01-04' }));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, '找不到這一週');
});

test('標記出刊不存在的週回 404', async () => {
  const response = await admin('/api/admin/generate', post({ sunday: '2099-01-04' }));
  assert.equal(response.status, 404);
});

test('修改不存在的週的節期回 404', async () => {
  const response = await admin('/api/admin/occasion', post({ sunday: '2099-01-04', name: '聖誕主日' }));
  assert.equal(response.status, 404);
});

test('成員角色不正確時回 400', async () => {
  const response = await admin(
    '/api/admin/member',
    post({ lineUserId: 'Ubadrole', displayName: '測試', unitId: youth, role: 'superuser' }),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, '角色不正確');
});

test('團契刪除別的單位的項目時，錯誤訊息是只能刪自己的', async () => {
  const churchItem = (await itemsForWeek(db, '2026-08-02')).find((item) => item.unitId === church)!;

  const response = await asMember('Uyouth', `/api/item?id=${churchItem.id}`, { method: 'DELETE' });

  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, '只能刪除自己團契的內容');
  assert.ok(await itemById(db, churchItem.id));
});

test('首頁導向 LIFF 入口', async () => {
  const response = await fetch(base + '/', { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/liff');
});

test('印出的週報與後台的佔位區塊都不含講章大綱', async () => {
  const printed = await (await admin('/bulletin/2026-08-02')).text();
  assert.doesNotMatch(printed, /講章大綱/);

  const review = await (await admin('/api/admin/review?sunday=2026-08-02')).json();
  assert.deepEqual(
    review.placeholderBlocks.map((p: { block: string }) => p.block),
    ['liturgy', 'roster', 'finance'],
  );
});

test('幹事設定節期後，週報顯示新的名稱', async () => {
  const response = await admin('/api/admin/occasion', post({ sunday: '2026-09-20', name: '設立七十週年感恩主日' }));
  assert.equal(response.status, 200);

  const printed = await (await admin('/bulletin/2026-09-20')).text();
  assert.match(printed, /設立七十週年感恩主日/);
});

test('節期送出空白時，恢復成推算的節期', async () => {
  await admin('/api/admin/occasion', post({ sunday: '2026-09-20', name: '自訂節期' }));

  const response = await admin('/api/admin/occasion', post({ sunday: '2026-09-20', name: '' }));
  assert.equal(response.status, 200);

  const printed = await (await admin('/bulletin/2026-09-20')).text();
  assert.doesNotMatch(printed, /自訂節期/);
  assert.match(printed, /聖經學院奉獻主日/);
});

test('停用的成員無法再使用 LIFF 頁面', async () => {
  const created = await (await admin('/api/admin/member', post({ lineUserId: 'Uleaving', displayName: '卸任同工', unitId: youth }))).json();

  const response = await admin('/api/admin/member/deactivate', post({ id: created.id }));
  assert.equal(response.status, 200);

  assert.equal((await asMember('Uleaving', '/api/session', { method: 'POST' })).status, 403);
});

test('停用的成員重新綁定後可以再使用', async () => {
  const created = await (await admin('/api/admin/member', post({ lineUserId: 'Ureturning', displayName: '回任同工', unitId: youth }))).json();
  await admin('/api/admin/member/deactivate', post({ id: created.id }));

  await admin('/api/admin/member', post({ lineUserId: 'Ureturning', displayName: '回任同工', unitId: youth }));

  assert.equal((await asMember('Ureturning', '/api/session', { method: 'POST' })).status, 200);
});

test('停用的單位用同一個名稱重新新增後恢復使用', async () => {
  const created = await (await admin('/api/admin/unit', post({ name: '社青團契', category: 'fellowship' }))).json();
  await admin('/api/admin/unit/deactivate', post({ id: created.id }));

  const again = await admin('/api/admin/unit', post({ name: '社青團契', category: 'fellowship' }));

  assert.equal(again.status, 201);
  assert.equal((await again.json()).id, created.id);
  const units = (await (await admin('/api/admin/units')).json()).units;
  assert.equal(units.some((unit: { name: string }) => unit.name === '社青團契'), true);
});

test('後台列出使用中的規則，停用規則後回傳清掉的空白場次筆數', async () => {
  const unit = await (await admin('/api/admin/unit', post({ name: '長青團契', category: 'fellowship' }))).json();
  const created = await (
    await admin('/api/admin/rule', post({ unitId: unit.id, rrule: 'FREQ=WEEKLY;BYDAY=WE', anchor: '2026-08-05', defaultTime: '09:30' }))
  ).json();

  const listResponse = await admin('/api/admin/rules');
  assert.equal(listResponse.status, 200);
  const listed = (await listResponse.json()).rules;
  assert.equal(listed.some((rule: { id: number }) => rule.id === created.id), true);

  const response = await admin('/api/admin/rule/deactivate', post({ id: created.id }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).removed, created.skeletonsAdded);

  const after = (await (await admin('/api/admin/rules')).json()).rules;
  assert.equal(after.some((rule: { id: number }) => rule.id === created.id), false);
});

test('後台帶 id 修改規則，列表反映新值；不存在的規則回 404', async () => {
  const unit = await (await admin('/api/admin/unit', post({ name: '松年團契', category: 'fellowship' }))).json();
  const created = await (
    await admin('/api/admin/rule', post({ unitId: unit.id, rrule: 'FREQ=WEEKLY;BYDAY=TU', anchor: '2026-08-04', defaultTime: '09:30' }))
  ).json();

  const response = await admin(
    '/api/admin/rule',
    post({ id: created.id, rrule: 'FREQ=WEEKLY;BYDAY=TU', anchor: '2026-08-04', defaultTime: '10:00', defaultPlace: '副堂' }),
  );
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.id, created.id);
  assert.equal(result.stranded, 0);
  const rule = (await (await admin('/api/admin/rules')).json()).rules.find((r: { id: number }) => r.id === created.id);
  assert.equal(rule.defaultTime, '10:00');
  assert.equal(rule.defaultPlace, '副堂');

  const missing = await admin('/api/admin/rule', post({ id: 99999, rrule: 'FREQ=WEEKLY;BYDAY=TU', anchor: '2026-08-04' }));
  assert.equal(missing.status, 404);
});

test('標記出刊後，可以打開當時存下的週報', async () => {
  await admin('/api/admin/item', post({ unitId: church, category: 'church', startSunday: '2026-09-06', endSunday: '2026-09-06', body: '九月份長執會' }));

  await admin('/api/admin/generate', post({ sunday: '2026-09-06' }));

  const printed = await admin('/bulletin/2026-09-06/printed');
  assert.equal(printed.status, 200);
  assert.match(await printed.text(), /九月份長執會/);
});

test('出刊後團契改了跨週消息，出刊版本不變，即時版會變', async () => {
  const created = await (
    await asMember('Uyouth', '/api/item', post({ category: 'fellowship', startSunday: '2026-09-13', endSunday: '2026-09-27', body: '少年團契九月退修會' }))
  ).json();
  await admin('/api/admin/generate', post({ sunday: '2026-09-13' }));

  await asMember('Uyouth', '/api/item', post({ id: created.id, body: '少年團契十月退修會' }));

  const printed = await (await admin('/bulletin/2026-09-13/printed')).text();
  const live = await (await admin('/bulletin/2026-09-13')).text();
  assert.match(printed, /九月退修會/);
  assert.match(live, /十月退修會/);
});

test('沒有出刊版本的週，打開出刊版本回 404', async () => {
  const response = await admin('/bulletin/2026-10-25/printed');
  assert.equal(response.status, 404);
});

test('快照保留期限只接受 0、90、30、7 天，設定會存進資料庫', async () => {
  const rejected = await admin('/api/admin/setting/snapshot-retention', post({ days: 45 }));
  assert.equal(rejected.status, 400);

  const accepted = await admin('/api/admin/setting/snapshot-retention', post({ days: 30 }));
  assert.equal(accepted.status, 200);
  assert.equal((await loadSettings(db)).snapshotRetentionDays, 30);

  await admin('/api/admin/setting/snapshot-retention', post({ days: 0 }));
});

test('幹事載入後台時清掉過期的快照，週報資料仍在，即時版仍能打開', async () => {
  await admin('/api/admin/generate', post({ sunday: '2026-09-06' }));
  await admin('/api/admin/setting/snapshot-retention', post({ days: 30 }));
  try {
    await withClock(new Date('2026-12-01T04:00:00Z'), () => admin('/api/admin/review'));

    assert.equal((await admin('/bulletin/2026-09-06/printed')).status, 404);
    const live = await admin('/bulletin/2026-09-06');
    assert.equal(live.status, 200);
    assert.match(await live.text(), /九月份長執會/);
  } finally {
    await admin('/api/admin/setting/snapshot-retention', post({ days: 0 }));
  }
});

const cron = (authorization?: string) =>
  fetch(base + '/api/cron/nudge', authorization ? { headers: { Authorization: authorization } } : {});

test('排程催稿沒帶或帶錯權杖時回 401，不推播', async () => {
  pushed.length = 0;

  assert.equal((await cron()).status, 401);
  assert.equal((await cron('Bearer wrong-secret')).status, 401);
  assert.equal((await asMember('Uyouth', '/api/cron/nudge')).status, 401);

  assert.deepEqual(pushed, []);
});

test('伺服器沒設定 CRON_SECRET 時，排程催稿一律回 401', async () => {
  pushed.length = 0;
  delete process.env.CRON_SECRET;
  try {
    assert.equal((await cron('Bearer ')).status, 401);
    assert.equal((await cron('Bearer undefined')).status, 401);
  } finally {
    process.env.CRON_SECRET = 'test-cron-secret';
  }
  assert.deepEqual(pushed, []);
});

test('排程催稿帶對權杖時只推給未確認的單位，回傳送出與失敗數', async () => {
  pushed.length = 0;
  const expected = (await nudgeTargets(db, '2026-08-02')).map((member) => member.lineUserId);
  assert.ok(expected.length > 0);

  const response = await cron('Bearer test-cron-secret');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sunday: '2026-08-02', sent: expected.length, failed: 0 });
  assert.deepEqual(pushed, expected);
  assert.equal(pushed.includes('Uchurch'), false);
});

test('團契的 session 帶本週確認狀態：沒確認是 null，確認後有時間和確認的人', async () => {
  const unit = await addUnit(db, '確認狀態團契', 'fellowship');
  await addMember(db, 'Uconfirmer', '確認同工', unit, 'contributor');

  const before = await (await asMember('Uconfirmer', '/api/session', { method: 'POST' })).json();
  assert.equal(before.confirmation, null);

  await asMember('Uconfirmer', '/api/confirm', post({ sunday: before.currentSunday }));
  const after = await (await asMember('Uconfirmer', '/api/session', { method: 'POST' })).json();
  assert.equal(after.confirmation.confirmedBy, '確認同工');
  assert.match(after.confirmation.confirmedAt, /^\d{4}-\d{2}-\d{2}/);
});

test('團契的計畫附上自己單位啟用中的規則，不含別的單位和停用的', async () => {
  const unit = await addUnit(db, '規則列表團契', 'fellowship');
  await addMember(db, 'Urules', '規則同工', unit, 'contributor');
  const kept = await addRule(db, {
    unitId: unit, category: 'meeting', rrule: 'FREQ=WEEKLY;BYDAY=SA', anchor: '2026-08-01', defaultTime: '19:30', defaultPlace: '副堂',
  });
  const stopped = await addRule(db, {
    unitId: unit, category: 'meeting', rrule: 'FREQ=WEEKLY;BYDAY=WE', anchor: '2026-08-05', defaultTime: '20:00', defaultPlace: null,
  });
  await admin('/api/admin/rule/deactivate', post({ id: stopped }));

  const plan = await (await asMember('Urules', '/api/plan')).json();
  assert.deepEqual(plan.rules, [{ id: kept, label: '每週六', defaultTime: '19:30', defaultPlace: '副堂' }]);
});

test('舊的填寫頁網址轉到合併後的 /liff，舊推播連結和圖文選單照樣能用', async () => {
  const response = await fetch(base + '/liff/plan', { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/liff');
});

test('/liff 送出合併後的設定頁：本週、固定聚會、其他聚會、團契消息四區', async () => {
  const page = await (await fetch(base + '/liff')).text();
  for (const id of ['sec-week', 'sec-rules', 'sec-meetings', 'sec-messages']) {
    assert.ok(page.includes(`id="${id}"`), `少了 ${id}`);
  }
});
