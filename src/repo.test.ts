import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, run } from './db.ts';
import { parseDate, rollingWindow } from './week.ts';
import {
  ADMIN,
  addItem,
  addMember,
  addRule,
  addUnit,
  allowedCategories,
  changedSince,
  activeRules,
  confirmWeek,
  deactivateRule,
  deactivateUnit,
  deleteItem,
  ensureWeeks,
  fillRateForWeek,
  fillRateToDate,
  isLocked,
  itemById,
  itemsForWeek,
  listUnits,
  markGenerated,
  pendingUnits,
  placeholdersForWeek,
  pruneSnapshots,
  reopenWeek,
  saveSnapshot,
  scheduleError,
  setPlaceholder,
  snapshotFor,
  syncSkeletons,
  taipeiNow,
  updateItem,
  updateRule,
} from './repo.ts';
import { weekCsv, csvCell, dumpJson } from './export.ts';
import { saveSettings } from './settings.ts';

const WINDOW = rollingWindow(parseDate('2026-08-02'));

async function seeded() {
  const db = await openDb(':memory:');
  await ensureWeeks(db, WINDOW);
  const youth = await addUnit(db, '少年團契', 'fellowship');
  const women = await addUnit(db, '婦女團契', 'fellowship');
  await addRule(db, {
    unitId: youth,
    category: 'meeting',
    rrule: 'FREQ=WEEKLY;BYDAY=SU',
    anchor: '2026-08-02',
    defaultTime: '12:30',
    defaultPlace: '三樓大教室',
  });
  return { db, youth, women };
}

test('補週不會蓋掉既有的週', async () => {
  const db = await openDb(':memory:');
  assert.equal(await ensureWeeks(db, WINDOW), 13);
  assert.equal(await ensureWeeks(db, WINDOW), 0);
});

test('骨架寫入可以重跑而不重複', async () => {
  const { db } = await seeded();
  assert.equal(await syncSkeletons(db, WINDOW), 13);
  assert.equal(await syncSkeletons(db, WINDOW), 0);
  assert.equal((await itemsForWeek(db, '2026-08-02')).length, 1);
});

test('跨週公告在區間內的每一週都出現', async () => {
  const { db, women } = await seeded();
  await run(
    db,
    `INSERT INTO item (unit_id, category, body, start_sunday, end_sunday, updated_at)
     VALUES (?, 'fellowship', '公告 2026 年會員名單', '2026-08-02', '2026-08-30', '2026-07-30T10:00')`,
    women,
  );
  for (const sunday of ['2026-08-02', '2026-08-16', '2026-08-30']) {
    assert.equal((await itemsForWeek(db, sunday)).some((i) => i.unitName === '婦女團契'), true);
  }
  assert.equal((await itemsForWeek(db, '2026-09-06')).some((i) => i.unitName === '婦女團契'), false);
});

test('未確認的單位會被列出，確認後消失', async () => {
  const { db, youth } = await seeded();
  assert.equal((await pendingUnits(db, '2026-08-02')).length, 2);
  await confirmWeek(db, '2026-08-02', youth, null);
  assert.deepEqual((await pendingUnits(db, '2026-08-02')).map((u) => u.name), ['婦女團契']);
});

test('重複確認不會出錯，只更新時間', async () => {
  const { db, youth } = await seeded();
  await confirmWeek(db, '2026-08-02', youth, null);
  await confirmWeek(db, '2026-08-02', youth, null);
  assert.equal((await pendingUnits(db, '2026-08-02')).length, 1);
});

test('待審清單只列團契改過的，出刊後只列之後改的', async () => {
  const { db } = await seeded();
  const member = { memberId: null, via: 'member' as const };
  await syncSkeletons(db, WINDOW);
  // 系統產生的空白骨架沒有人寫過內容，不需要審。
  assert.equal((await changedSince(db, '2026-08-02')).length, 0);

  const item = (await itemsForWeek(db, '2026-08-02'))[0];
  await updateItem(db, item.id, { topic: '八八節' }, member);
  assert.equal((await changedSince(db, '2026-08-02')).length, 1);

  await markGenerated(db, '2026-08-02');
  assert.equal((await changedSince(db, '2026-08-02')).length, 0);

  await updateItem(db, item.id, { leader: '青年同工' }, member);
  const changed = await changedSince(db, '2026-08-02');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].leader, '青年同工');
});

test('CSV 逗號引號換行都要跳脫', async () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('he said "hi"'), '"he said ""hi"""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('平安'), '平安');
});

test('匯出的 CSV 帶 BOM 且含當週項目', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const csv = await weekCsv(db, '2026-08-02');
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.equal(csv.includes('少年團契'), true);
  assert.equal(csv.includes('三樓大教室'), true);
});

const MEMBER = { memberId: null, via: 'member' as const };

test('截稿以台灣時間判斷', async () => {
  const { db } = await seeded();
  // 2026-08-02 這份週報的截稿是 7/31（五）18:00 台灣時間，也就是 10:00 UTC。
  assert.equal(await isLocked(db, '2026-08-02', new Date('2026-07-31T09:59:00Z')), false);
  assert.equal(await isLocked(db, '2026-08-02', new Date('2026-07-31T10:00:00Z')), true);
});

test('台灣時間換算不受主機時區影響', async () => {
  assert.equal(taipeiNow(new Date('2026-07-31T16:30:00Z')), '2026-08-01T00:30');
});

test('幹事重新開放後團契又能修改', async () => {
  const { db } = await seeded();
  const early = new Date('2026-07-31T01:00:00Z');
  await markGenerated(db, '2026-08-02');
  assert.equal(await isLocked(db, '2026-08-02', early), true);
  assert.equal(await reopenWeek(db, '2026-08-02', '2026-08-01T12:00'), null);
  assert.equal(await isLocked(db, '2026-08-02', early), false);
  assert.match(await reopenWeek(db, '2026-08-02', '明天') ?? '', /格式/);
});

test('刊登區間必須落在已建立的週內', async () => {
  const { db } = await seeded();
  assert.equal(await scheduleError(db, '2026-08-02', '2026-08-16'), null);
  assert.match(await scheduleError(db, '2026-08-16', '2026-08-02') ?? '', /早於/);
  assert.match(await scheduleError(db, '2026-08-02', '2027-01-03') ?? '', /範圍/);
});

test('團契只能發聚會與團契消息，教會層級才能發其他分類', async () => {
  assert.deepEqual(allowedCategories('fellowship'), ['meeting', 'fellowship']);
  assert.deepEqual(allowedCategories('ministry'), ['meeting', 'fellowship']);
  assert.equal(allowedCategories('church').includes('prayer'), true);
});

test('規則產生的骨架不能改日期也不能刪，暫停就寫在主題裡', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const skeleton = (await itemsForWeek(db, '2026-08-02'))[0];
  await updateItem(db, skeleton.id, { eventDate: '2026-08-03', topic: '本週暫停' }, ADMIN);
  const after = (await itemById(db, skeleton.id))!;
  assert.equal(after.eventDate, '2026-08-02');
  assert.equal(after.topic, '本週暫停');
  assert.equal(await deleteItem(db, skeleton.id), false);
});

test('代填率只看內容第一次是誰填的', async () => {
  const { db, women } = await seeded();
  await syncSkeletons(db, WINDOW);
  const skeleton = (await itemsForWeek(db, '2026-08-02'))[0];
  await updateItem(db, skeleton.id, { topic: '八八節' }, MEMBER);
  // 幹事事後修錯字，不算幹事代填。
  await updateItem(db, skeleton.id, { topic: '八八節聚會' }, ADMIN);
  await addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '幹事代打的消息' },
    ADMIN,
  );
  assert.deepEqual(await fillRateForWeek(db, '2026-08-02'), { admin: 1, member: 1, rate: 0.5 });
  assert.equal((await itemById(db, skeleton.id))!.filledVia, 'member');
  assert.equal((await itemById(db, skeleton.id))!.updatedVia, 'admin');
});

test('空白的骨架不算進代填率', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  assert.deepEqual(await fillRateForWeek(db, '2026-08-02'), { admin: 0, member: 0, rate: null });
});

test('累計代填率只算已出刊的週，跨週項目只算一次', async () => {
  const { db, women } = await seeded();
  await addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-16', body: '連登三週' },
    MEMBER,
  );
  await addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-23', endSunday: '2026-08-23', body: '還沒出刊' },
    ADMIN,
  );
  assert.deepEqual(await fillRateToDate(db), { admin: 0, member: 0, rate: null });
  await markGenerated(db, '2026-08-02');
  await markGenerated(db, '2026-08-09');
  assert.deepEqual(await fillRateToDate(db), { admin: 0, member: 1, rate: 0 });
});

test('幹事自己改的項目不列入待審', async () => {
  const { db, women } = await seeded();
  await addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '幹事新增' },
    ADMIN,
  );
  await addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '團契新增' },
    MEMBER,
  );
  assert.deepEqual((await changedSince(db, '2026-08-02')).map((item) => item.body), ['團契新增']);
});

test('佔位區塊只接受圖片格式的 data URL', async () => {
  const { db } = await seeded();
  assert.equal(await setPlaceholder(db, '2026-08-02', 'finance', { image: 'data:image/png;base64,iVBORw0KGgo=' }), null);
  assert.match(await setPlaceholder(db, '2026-08-02', 'finance', { image: 'data:text/html;base64,PHNjcmlwdD4=' }) ?? '', /格式/);
  assert.match(await setPlaceholder(db, '2026-08-02', 'finance', { image: 'javascript:alert(1)' }) ?? '', /格式/);
  assert.match(await setPlaceholder(db, '2026-08-02', 'nope', { text: '內容' }) ?? '', /區塊/);
});

test('佔位區塊的文字與圖片都清空後整筆移除', async () => {
  const { db } = await seeded();
  await setPlaceholder(db, '2026-08-02', 'roster', { text: '第一組' });
  assert.equal((await placeholdersForWeek(db, '2026-08-02')).length, 1);
  await setPlaceholder(db, '2026-08-02', 'roster', { text: '   ' });
  assert.equal((await placeholdersForWeek(db, '2026-08-02')).length, 0);
});

test('教會層級的內容不算進代填率，也不在每週確認名單', async () => {
  const { db } = await seeded();
  const church = await addUnit(db, '教會', 'church');
  await addItem(
    db,
    { unitId: church, category: 'prayer', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '為教會肢體代禱' },
    ADMIN,
  );
  assert.deepEqual(await fillRateForWeek(db, '2026-08-02'), { admin: 0, member: 0, rate: null });
  assert.equal((await pendingUnits(db, '2026-08-02')).some((unit) => unit.name === '教會'), false);
});

test('更新既有成員時回傳的是那位成員的 id', async () => {
  const db = await openDb(':memory:');
  const youth = await addUnit(db, '少年團契', 'fellowship');
  const first = await addMember(db, 'Ufirst', '第一位', youth, 'contributor');
  await addMember(db, 'Usecond', '第二位', youth, 'contributor');

  const updated = await addMember(db, 'Ufirst', '第一位改名', youth, 'secretary');

  assert.equal(updated, first);
});

test('講章大綱已不是佔位區塊', async () => {
  const db = await openDb(':memory:');
  await ensureWeeks(db, rollingWindow(parseDate('2026-07-31')));

  assert.equal(await setPlaceholder(db, '2026-08-02', 'sermon', { text: '講章' }), '沒有這個區塊');
});

test('停用的單位不出現在單位列表，也不在催稿名單裡', async () => {
  const { db, women } = await seeded();

  await deactivateUnit(db, women);

  assert.equal((await listUnits(db)).some((unit) => unit.id === women), false);
  assert.equal((await pendingUnits(db, '2026-08-02')).some((unit) => unit.id === women), false);
});

test('停用的規則不再產生新場次', async () => {
  const { db } = await seeded();
  const rule = (await activeRules(db))[0];

  await deactivateRule(db, rule.id);

  assert.equal(await syncSkeletons(db, WINDOW), 0);
});

test('停用單位後，它的規則不再產生新場次', async () => {
  const { db, youth } = await seeded();

  await deactivateUnit(db, youth);

  assert.equal(await syncSkeletons(db, WINDOW), 0);
});

// 2026-07-31（五）08:00 台灣時間，8/02 那一週還沒截稿。
const BEFORE_FIRST_DEADLINE = new Date('2026-07-31T00:00:00Z');

test('停用規則時，刪除未截稿週裡沒人動過的空白場次', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const rule = (await activeRules(db))[0];

  const removed = await deactivateRule(db, rule.id, BEFORE_FIRST_DEADLINE);

  assert.equal(removed, 13);
  assert.equal((await itemsForWeek(db, '2026-08-09')).some((item) => item.ruleId === rule.id), false);
});

test('停用規則時，有人改過任何欄位的場次保留，已截稿的週也不動', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const rule = (await activeRules(db))[0];
  const edited = (await itemsForWeek(db, '2026-08-16')).find((item) => item.ruleId === rule.id)!;
  await updateItem(db, edited.id, { place: '副堂' }, ADMIN);
  await markGenerated(db, '2026-08-02');

  const removed = await deactivateRule(db, rule.id, BEFORE_FIRST_DEADLINE);

  assert.equal(removed, 11);
  assert.ok(await itemById(db, edited.id));
  assert.equal((await itemsForWeek(db, '2026-08-02')).some((item) => item.ruleId === rule.id), true);
});

test('修改規則時間：未截稿的空白場次換成新時間，已截稿的週不變', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  await markGenerated(db, '2026-08-02');
  const rule = (await activeRules(db))[0];

  await updateRule(db, rule.id, { ...rule, defaultTime: '13:00' }, WINDOW, BEFORE_FIRST_DEADLINE);

  const timeOn = async (sunday: string) =>
    (await itemsForWeek(db, sunday)).find((item) => item.ruleId === rule.id)?.eventTime;
  assert.equal(await timeOn('2026-08-09'), '13:00');
  assert.equal(await timeOn('2026-08-02'), '12:30');
  assert.equal((await activeRules(db))[0].defaultTime, '13:00');
});

test('修改規則時間：已填主題、時間還是舊預設的場次跟著改，主題保留', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const rule = (await activeRules(db))[0];
  const filled = (await itemsForWeek(db, '2026-08-16')).find((item) => item.ruleId === rule.id)!;
  await updateItem(db, filled.id, { topic: '詩歌分享' }, ADMIN);

  await updateRule(db, rule.id, { ...rule, defaultTime: '13:00', defaultPlace: '副堂' }, WINDOW, BEFORE_FIRST_DEADLINE);

  const after = (await itemById(db, filled.id))!;
  assert.equal(after.eventTime, '13:00');
  assert.equal(after.place, '副堂');
  assert.equal(after.topic, '詩歌分享');
});

test('修改規則時間：時間被個別改過的場次不動', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const rule = (await activeRules(db))[0];
  const special = (await itemsForWeek(db, '2026-08-16')).find((item) => item.ruleId === rule.id)!;
  await updateItem(db, special.id, { eventTime: '19:00' }, ADMIN);

  await updateRule(db, rule.id, { ...rule, defaultTime: '13:00' }, WINDOW, BEFORE_FIRST_DEADLINE);

  assert.equal((await itemById(db, special.id))!.eventTime, '19:00');
});

test('規則從週日改成週六：空白週日刪掉、產生週六場次，已填的週日留著並計入 stranded，已出刊的週不加', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  await markGenerated(db, '2026-08-02');
  const rule = (await activeRules(db))[0];
  const filled = (await itemsForWeek(db, '2026-08-16')).find((item) => item.ruleId === rule.id)!;
  await updateItem(db, filled.id, { topic: '詩歌分享' }, ADMIN);

  const result = await updateRule(db, rule.id, { ...rule, rrule: 'FREQ=WEEKLY;BYDAY=SA' }, WINDOW, BEFORE_FIRST_DEADLINE);

  const datesIn = async (sunday: string) =>
    (await itemsForWeek(db, sunday)).filter((item) => item.ruleId === rule.id).map((item) => item.eventDate);
  assert.deepEqual(await datesIn('2026-08-02'), ['2026-08-02']);
  // 週報的一週是主日到週六，所以週六 8/15 屬於 8/09 那一期。
  assert.deepEqual(await datesIn('2026-08-09'), ['2026-08-15']);
  assert.deepEqual((await datesIn('2026-08-16')).sort(), ['2026-08-16', '2026-08-22']);
  assert.equal(result!.stranded, 1);
});

test('修改不存在的規則回傳 null，什麼都不改', async () => {
  const { db } = await seeded();
  await syncSkeletons(db, WINDOW);
  const rule = (await activeRules(db))[0];

  assert.equal(await updateRule(db, 999, { ...rule, defaultTime: '13:00' }, WINDOW, BEFORE_FIRST_DEADLINE), null);
  assert.equal((await activeRules(db))[0].defaultTime, '12:30');
});

test('停用單位時，它所有規則的未來空白場次一併刪除', async () => {
  const { db, youth } = await seeded();
  await syncSkeletons(db, WINDOW);

  const removed = await deactivateUnit(db, youth, BEFORE_FIRST_DEADLINE);

  assert.equal(removed, 13);
  assert.equal((await itemsForWeek(db, '2026-08-09')).some((item) => item.unitId === youth), false);
});

test('重複標記出刊時覆蓋快照，只留最後一次', async () => {
  const { db } = await seeded();
  await saveSnapshot(db, '2026-08-02', '<p>第一次</p>');

  await saveSnapshot(db, '2026-08-02', '<p>第二次</p>');

  assert.equal(await snapshotFor(db, '2026-08-02'), '<p>第二次</p>');
});

test('保留 30 天時，主日早於 30 天前的快照會刪除，較新的保留', async () => {
  const { db } = await seeded();
  await saveSnapshot(db, '2026-08-02', '<p>8/02</p>');
  await saveSnapshot(db, '2026-08-30', '<p>8/30</p>');

  const removed = await pruneSnapshots(db, 30, new Date('2026-09-10T04:00:00Z')); // 台灣 9/10 中午

  assert.equal(removed, 1);
  assert.equal(await snapshotFor(db, '2026-08-02'), null);
  assert.equal(await snapshotFor(db, '2026-08-30'), '<p>8/30</p>');
});

test('保留期限設為 0（永不刪除）時，任何快照都不會被刪除', async () => {
  const { db } = await seeded();
  await saveSnapshot(db, '2026-08-02', '<p>8/02</p>');

  const removed = await pruneSnapshots(db, 0, new Date('2030-01-01T04:00:00Z'));

  assert.equal(removed, 0);
  assert.equal(await snapshotFor(db, '2026-08-02'), '<p>8/02</p>');
});

test('全庫備份包含出刊快照', async () => {
  const { db } = await seeded();
  await saveSnapshot(db, '2026-08-02', '<p>出刊版</p>');

  const dump = JSON.parse(await dumpJson(db));

  assert.equal(dump.bulletin_snapshot?.length, 1);
  assert.equal(dump.bulletin_snapshot[0].html, '<p>出刊版</p>');
});

test('全庫備份包含幹事的設定', async () => {
  const { db } = await seeded();
  await saveSettings(db, { snapshotRetentionDays: 30 });

  const dump = JSON.parse(await dumpJson(db));

  assert.deepEqual(dump.setting, [{ key: 'snapshotRetentionDays', value: '30' }]);
});
