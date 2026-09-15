process.env.LIFF_ID ??= 'test-liff-id';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.ts';
import { addMember, addUnit, confirmWeek, ensureWeeks } from './repo.ts';
import { nudgeTargets, nudgeText } from './nudge.ts';
import { parseDate, rollingWindow } from './week.ts';

const SUNDAY = '2026-08-02';

function seeded() {
  const db = openDb(':memory:');
  ensureWeeks(db, rollingWindow(parseDate(SUNDAY)));
  const youth = addUnit(db, '少年團契', 'fellowship');
  const women = addUnit(db, '婦女團契', 'fellowship');
  addMember(db, 'Uyouth', '少年同工', youth, 'contributor');
  addMember(db, 'Uwomen', '婦女同工', women, 'contributor');
  addMember(db, 'Uclerk', '幹事', null, 'secretary');
  return { db, youth, women };
}

test('只催還沒確認的單位', () => {
  const { db, youth } = seeded();
  assert.deepEqual(
    nudgeTargets(db, SUNDAY).map((m) => m.displayName),
    ['少年同工', '婦女同工'],
  );

  confirmWeek(db, SUNDAY, youth, null);
  assert.deepEqual(
    nudgeTargets(db, SUNDAY).map((m) => m.displayName),
    ['婦女同工'],
  );
});

test('沒有綁定單位的人不會被催', () => {
  const { db } = seeded();
  assert.equal(
    nudgeTargets(db, SUNDAY).some((m) => m.displayName === '幹事'),
    false,
  );
});

test('全部確認後不再推播', () => {
  const { db, youth, women } = seeded();
  confirmWeek(db, SUNDAY, youth, null);
  confirmWeek(db, SUNDAY, women, null);
  assert.deepEqual(nudgeTargets(db, SUNDAY), []);
});

test('訊息包含單位名稱、日期與連結', () => {
  const { db } = seeded();
  const member = nudgeTargets(db, SUNDAY)[0];
  const text = nudgeText(member, SUNDAY, 'https://liff.line.me/test-liff-id');
  assert.match(text, /少年團契/);
  assert.match(text, /2026-08-02/);
  assert.match(text, /沒有異動/);
  assert.match(text, /https:\/\/liff\.line\.me\/test-liff-id/);
});
