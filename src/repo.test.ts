import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.ts';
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
} from './repo.ts';
import { weekCsv, csvCell, dumpJson } from './export.ts';

const WINDOW = rollingWindow(parseDate('2026-08-02'));

function seeded() {
  const db = openDb(':memory:');
  ensureWeeks(db, WINDOW);
  const youth = addUnit(db, '少年團契', 'fellowship');
  const women = addUnit(db, '婦女團契', 'fellowship');
  addRule(db, {
    unitId: youth,
    category: 'meeting',
    rrule: 'FREQ=WEEKLY;BYDAY=SU',
    anchor: '2026-08-02',
    defaultTime: '12:30',
    defaultPlace: '三樓大教室',
  });
  return { db, youth, women };
}

test('補週不會蓋掉既有的週', () => {
  const db = openDb(':memory:');
  assert.equal(ensureWeeks(db, WINDOW), 13);
  assert.equal(ensureWeeks(db, WINDOW), 0);
});

test('骨架寫入可以重跑而不重複', () => {
  const { db } = seeded();
  assert.equal(syncSkeletons(db, WINDOW), 13);
  assert.equal(syncSkeletons(db, WINDOW), 0);
  assert.equal(itemsForWeek(db, '2026-08-02').length, 1);
});

test('跨週公告在區間內的每一週都出現', () => {
  const { db, women } = seeded();
  db.prepare(
    `INSERT INTO item (unit_id, category, body, start_sunday, end_sunday, updated_at)
     VALUES (?, 'fellowship', '公告 2026 年會員名單', '2026-08-02', '2026-08-30', '2026-07-30T10:00')`,
  ).run(women);
  for (const sunday of ['2026-08-02', '2026-08-16', '2026-08-30']) {
    assert.equal(itemsForWeek(db, sunday).some((i) => i.unitName === '婦女團契'), true);
  }
  assert.equal(itemsForWeek(db, '2026-09-06').some((i) => i.unitName === '婦女團契'), false);
});

test('未確認的單位會被列出，確認後消失', () => {
  const { db, youth } = seeded();
  assert.equal(pendingUnits(db, '2026-08-02').length, 2);
  confirmWeek(db, '2026-08-02', youth, null);
  assert.deepEqual(pendingUnits(db, '2026-08-02').map((u) => u.name), ['婦女團契']);
});

test('重複確認不會出錯，只更新時間', () => {
  const { db, youth } = seeded();
  confirmWeek(db, '2026-08-02', youth, null);
  confirmWeek(db, '2026-08-02', youth, null);
  assert.equal(pendingUnits(db, '2026-08-02').length, 1);
});

test('待審清單只列團契改過的，出刊後只列之後改的', () => {
  const { db } = seeded();
  const member = { memberId: null, via: 'member' as const };
  syncSkeletons(db, WINDOW);
  // 系統產生的空白骨架沒有人寫過內容，不需要審。
  assert.equal(changedSince(db, '2026-08-02').length, 0);

  const item = itemsForWeek(db, '2026-08-02')[0];
  updateItem(db, item.id, { topic: '八八節' }, member);
  assert.equal(changedSince(db, '2026-08-02').length, 1);

  markGenerated(db, '2026-08-02');
  assert.equal(changedSince(db, '2026-08-02').length, 0);

  updateItem(db, item.id, { leader: '青年同工' }, member);
  const changed = changedSince(db, '2026-08-02');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].leader, '青年同工');
});

test('CSV 逗號引號換行都要跳脫', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('he said "hi"'), '"he said ""hi"""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('平安'), '平安');
});

test('匯出的 CSV 帶 BOM 且含當週項目', () => {
  const { db } = seeded();
  syncSkeletons(db, WINDOW);
  const csv = weekCsv(db, '2026-08-02');
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.equal(csv.includes('少年團契'), true);
  assert.equal(csv.includes('三樓大教室'), true);
});

const MEMBER = { memberId: null, via: 'member' as const };

test('截稿以台灣時間判斷', () => {
  const { db } = seeded();
  // 2026-08-02 這份週報的截稿是 7/31（五）18:00 台灣時間，也就是 10:00 UTC。
  assert.equal(isLocked(db, '2026-08-02', new Date('2026-07-31T09:59:00Z')), false);
  assert.equal(isLocked(db, '2026-08-02', new Date('2026-07-31T10:00:00Z')), true);
});

test('台灣時間換算不受主機時區影響', () => {
  assert.equal(taipeiNow(new Date('2026-07-31T16:30:00Z')), '2026-08-01T00:30');
});

test('幹事重新開放後團契又能修改', () => {
  const { db } = seeded();
  const early = new Date('2026-07-31T01:00:00Z');
  markGenerated(db, '2026-08-02');
  assert.equal(isLocked(db, '2026-08-02', early), true);
  assert.equal(reopenWeek(db, '2026-08-02', '2026-08-01T12:00'), null);
  assert.equal(isLocked(db, '2026-08-02', early), false);
  assert.match(reopenWeek(db, '2026-08-02', '明天') ?? '', /格式/);
});

test('刊登區間必須落在已建立的週內', () => {
  const { db } = seeded();
  assert.equal(scheduleError(db, '2026-08-02', '2026-08-16'), null);
  assert.match(scheduleError(db, '2026-08-16', '2026-08-02') ?? '', /早於/);
  assert.match(scheduleError(db, '2026-08-02', '2027-01-03') ?? '', /範圍/);
});

test('團契只能發聚會與團契消息，教會層級才能發其他分類', () => {
  assert.deepEqual(allowedCategories('fellowship'), ['meeting', 'fellowship']);
  assert.deepEqual(allowedCategories('ministry'), ['meeting', 'fellowship']);
  assert.equal(allowedCategories('church').includes('prayer'), true);
});

test('規則產生的骨架不能改日期也不能刪，暫停就寫在主題裡', () => {
  const { db } = seeded();
  syncSkeletons(db, WINDOW);
  const skeleton = itemsForWeek(db, '2026-08-02')[0];
  updateItem(db, skeleton.id, { eventDate: '2026-08-03', topic: '本週暫停' }, ADMIN);
  const after = itemById(db, skeleton.id)!;
  assert.equal(after.eventDate, '2026-08-02');
  assert.equal(after.topic, '本週暫停');
  assert.equal(deleteItem(db, skeleton.id), false);
});

test('代填率只看內容第一次是誰填的', () => {
  const { db, women } = seeded();
  syncSkeletons(db, WINDOW);
  const skeleton = itemsForWeek(db, '2026-08-02')[0];
  updateItem(db, skeleton.id, { topic: '八八節' }, MEMBER);
  // 幹事事後修錯字，不算幹事代填。
  updateItem(db, skeleton.id, { topic: '八八節聚會' }, ADMIN);
  addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '幹事代打的消息' },
    ADMIN,
  );
  assert.deepEqual(fillRateForWeek(db, '2026-08-02'), { admin: 1, member: 1, rate: 0.5 });
  assert.equal(itemById(db, skeleton.id)!.filledVia, 'member');
  assert.equal(itemById(db, skeleton.id)!.updatedVia, 'admin');
});

test('空白的骨架不算進代填率', () => {
  const { db } = seeded();
  syncSkeletons(db, WINDOW);
  assert.deepEqual(fillRateForWeek(db, '2026-08-02'), { admin: 0, member: 0, rate: null });
});

test('累計代填率只算已出刊的週，跨週項目只算一次', () => {
  const { db, women } = seeded();
  addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-16', body: '連登三週' },
    MEMBER,
  );
  addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-23', endSunday: '2026-08-23', body: '還沒出刊' },
    ADMIN,
  );
  assert.deepEqual(fillRateToDate(db), { admin: 0, member: 0, rate: null });
  markGenerated(db, '2026-08-02');
  markGenerated(db, '2026-08-09');
  assert.deepEqual(fillRateToDate(db), { admin: 0, member: 1, rate: 0 });
});

test('幹事自己改的項目不列入待審', () => {
  const { db, women } = seeded();
  addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '幹事新增' },
    ADMIN,
  );
  addItem(
    db,
    { unitId: women, category: 'fellowship', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '團契新增' },
    MEMBER,
  );
  assert.deepEqual(changedSince(db, '2026-08-02').map((item) => item.body), ['團契新增']);
});

test('佔位區塊只接受圖片格式的 data URL', () => {
  const { db } = seeded();
  assert.equal(setPlaceholder(db, '2026-08-02', 'finance', { image: 'data:image/png;base64,iVBORw0KGgo=' }), null);
  assert.match(setPlaceholder(db, '2026-08-02', 'finance', { image: 'data:text/html;base64,PHNjcmlwdD4=' }) ?? '', /格式/);
  assert.match(setPlaceholder(db, '2026-08-02', 'finance', { image: 'javascript:alert(1)' }) ?? '', /格式/);
  assert.match(setPlaceholder(db, '2026-08-02', 'nope', { text: '內容' }) ?? '', /區塊/);
});

test('佔位區塊的文字與圖片都清空後整筆移除', () => {
  const { db } = seeded();
  setPlaceholder(db, '2026-08-02', 'roster', { text: '第一組' });
  assert.equal(placeholdersForWeek(db, '2026-08-02').length, 1);
  setPlaceholder(db, '2026-08-02', 'roster', { text: '   ' });
  assert.equal(placeholdersForWeek(db, '2026-08-02').length, 0);
});

test('教會層級的內容不算進代填率，也不在每週確認名單', () => {
  const { db } = seeded();
  const church = addUnit(db, '教會', 'church');
  addItem(
    db,
    { unitId: church, category: 'prayer', startSunday: '2026-08-02', endSunday: '2026-08-02', body: '為教會肢體代禱' },
    ADMIN,
  );
  assert.deepEqual(fillRateForWeek(db, '2026-08-02'), { admin: 0, member: 0, rate: null });
  assert.equal(pendingUnits(db, '2026-08-02').some((unit) => unit.name === '教會'), false);
});

test('更新既有成員時回傳的是那位成員的 id', () => {
  const db = openDb(':memory:');
  const youth = addUnit(db, '少年團契', 'fellowship');
  const first = addMember(db, 'Ufirst', '第一位', youth, 'contributor');
  addMember(db, 'Usecond', '第二位', youth, 'contributor');

  const updated = addMember(db, 'Ufirst', '第一位改名', youth, 'secretary');

  assert.equal(updated, first);
});

test('講章大綱已不是佔位區塊', () => {
  const db = openDb(':memory:');
  ensureWeeks(db, rollingWindow(parseDate('2026-07-31')));

  assert.equal(setPlaceholder(db, '2026-08-02', 'sermon', { text: '講章' }), '沒有這個區塊');
});

test('停用的單位不出現在單位列表，也不在催稿名單裡', () => {
  const { db, women } = seeded();

  deactivateUnit(db, women);

  assert.equal(listUnits(db).some((unit) => unit.id === women), false);
  assert.equal(pendingUnits(db, '2026-08-02').some((unit) => unit.id === women), false);
});

test('停用的規則不再產生新場次', () => {
  const { db } = seeded();
  const rule = activeRules(db)[0];

  deactivateRule(db, rule.id);

  assert.equal(syncSkeletons(db, WINDOW), 0);
});

test('停用單位後，它的規則不再產生新場次', () => {
  const { db, youth } = seeded();

  deactivateUnit(db, youth);

  assert.equal(syncSkeletons(db, WINDOW), 0);
});

// 2026-07-31（五）08:00 台灣時間，8/02 那一週還沒截稿。
const BEFORE_FIRST_DEADLINE = new Date('2026-07-31T00:00:00Z');

test('停用規則時，刪除未截稿週裡沒人動過的空白場次', () => {
  const { db } = seeded();
  syncSkeletons(db, WINDOW);
  const rule = activeRules(db)[0];

  const removed = deactivateRule(db, rule.id, BEFORE_FIRST_DEADLINE);

  assert.equal(removed, 13);
  assert.equal(itemsForWeek(db, '2026-08-09').some((item) => item.ruleId === rule.id), false);
});

test('停用規則時，有人改過任何欄位的場次保留，已截稿的週也不動', () => {
  const { db } = seeded();
  syncSkeletons(db, WINDOW);
  const rule = activeRules(db)[0];
  const edited = itemsForWeek(db, '2026-08-16').find((item) => item.ruleId === rule.id)!;
  updateItem(db, edited.id, { place: '副堂' }, ADMIN);
  markGenerated(db, '2026-08-02');

  const removed = deactivateRule(db, rule.id, BEFORE_FIRST_DEADLINE);

  assert.equal(removed, 11);
  assert.ok(itemById(db, edited.id));
  assert.equal(itemsForWeek(db, '2026-08-02').some((item) => item.ruleId === rule.id), true);
});

test('停用單位時，它所有規則的未來空白場次一併刪除', () => {
  const { db, youth } = seeded();
  syncSkeletons(db, WINDOW);

  const removed = deactivateUnit(db, youth, BEFORE_FIRST_DEADLINE);

  assert.equal(removed, 13);
  assert.equal(itemsForWeek(db, '2026-08-09').some((item) => item.unitId === youth), false);
});

test('重複標記出刊時覆蓋快照，只留最後一次', () => {
  const { db } = seeded();
  saveSnapshot(db, '2026-08-02', '<p>第一次</p>');

  saveSnapshot(db, '2026-08-02', '<p>第二次</p>');

  assert.equal(snapshotFor(db, '2026-08-02'), '<p>第二次</p>');
});

test('保留 30 天時，主日早於 30 天前的快照會刪除，較新的保留', () => {
  const { db } = seeded();
  saveSnapshot(db, '2026-08-02', '<p>8/02</p>');
  saveSnapshot(db, '2026-08-30', '<p>8/30</p>');

  const removed = pruneSnapshots(db, 30, new Date('2026-09-10T04:00:00Z')); // 台灣 9/10 中午

  assert.equal(removed, 1);
  assert.equal(snapshotFor(db, '2026-08-02'), null);
  assert.equal(snapshotFor(db, '2026-08-30'), '<p>8/30</p>');
});

test('保留期限設為 0（永不刪除）時，任何快照都不會被刪除', () => {
  const { db } = seeded();
  saveSnapshot(db, '2026-08-02', '<p>8/02</p>');

  const removed = pruneSnapshots(db, 0, new Date('2030-01-01T04:00:00Z'));

  assert.equal(removed, 0);
  assert.equal(snapshotFor(db, '2026-08-02'), '<p>8/02</p>');
});

test('全庫備份包含出刊快照', () => {
  const { db } = seeded();
  saveSnapshot(db, '2026-08-02', '<p>出刊版</p>');

  const dump = JSON.parse(dumpJson(db));

  assert.equal(dump.bulletin_snapshot?.length, 1);
  assert.equal(dump.bulletin_snapshot[0].html, '<p>出刊版</p>');
});
