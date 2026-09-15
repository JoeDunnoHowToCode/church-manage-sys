import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.ts';
import { parseDate, rollingWindow } from './week.ts';
import {
  addRule,
  addUnit,
  changedSince,
  confirmWeek,
  ensureWeeks,
  itemsForWeek,
  markGenerated,
  pendingUnits,
  syncSkeletons,
  updateItem,
} from './repo.ts';
import { weekCsv, csvCell } from './export.ts';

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

test('產生週報前所有項目都要審，之後只審改過的', () => {
  const { db } = seeded();
  syncSkeletons(db, WINDOW);
  assert.equal(changedSince(db, '2026-08-02').length, 1);

  markGenerated(db, '2026-08-02');
  assert.equal(changedSince(db, '2026-08-02').length, 0);

  const item = itemsForWeek(db, '2026-08-02')[0];
  updateItem(db, item.id, { topic: '八八節', leader: '青年同工' }, null);
  const changed = changedSince(db, '2026-08-02');
  assert.equal(changed.length, 1);
  assert.equal(changed[0].topic, '八八節');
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
