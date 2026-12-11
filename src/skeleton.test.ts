// 情境取自範例長老教會 2026/08/02 第 31 週週報的實際聚會安排。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, rollingWindow } from './week.ts';
import { describeRule, expand, expandAll, type Rule } from './skeleton.ts';

const TODAY = parseDate('2026-08-02');
const WINDOW = rollingWindow(TODAY);

const weeklyWednesday: Rule = {
  id: 1,
  unitId: 10,
  category: 'meeting',
  rrule: 'FREQ=WEEKLY;BYDAY=WE',
  anchor: '2026-08-05',
  defaultTime: '20:00',
  defaultPlace: '副堂',
};

const secondSunday: Rule = {
  id: 2,
  unitId: 20,
  category: 'meeting',
  rrule: 'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=2',
  anchor: '2026-08-02',
  defaultTime: '12:30',
  defaultPlace: '三樓大教室',
};

test('每週三聚會歸入同一份週報，不跨到下一份', () => {
  const skeletons = expand(weeklyWednesday, WINDOW);
  const first = skeletons[0];
  assert.equal(first.eventDate, '2026-08-05');
  assert.equal(first.sunday, '2026-08-02');
  assert.equal(skeletons.length, 13);
});

test('每月第二個主日落在正確日期', () => {
  const dates = expand(secondSunday, WINDOW).map((s) => s.eventDate);
  assert.deepEqual(dates, ['2026-08-09', '2026-09-13', '2026-10-11']);
});

test('主日場次的所屬週報就是它自己', () => {
  for (const skeleton of expand(secondSunday, WINDOW)) {
    assert.equal(skeleton.sunday, skeleton.eventDate);
  }
});

test('骨架帶入規則的預設時間地點，內容欄位留空', () => {
  const skeleton = expand(secondSunday, WINDOW)[0];
  assert.equal(skeleton.eventTime, '12:30');
  assert.equal(skeleton.place, '三樓大教室');
  assert.equal(Object.hasOwn(skeleton, 'topic'), false);
  assert.equal(Object.hasOwn(skeleton, 'leader'), false);
});

test('所有場次都落在視野內', () => {
  const sundays = new Set(WINDOW.map((d) => d.toISOString().slice(0, 10)));
  for (const skeleton of expandAll([weeklyWednesday, secondSunday], WINDOW)) {
    assert.ok(sundays.has(skeleton.sunday));
  }
});

test('重跑產生相同結果，不會重複', () => {
  const once = expandAll([weeklyWednesday, secondSunday], WINDOW);
  const twice = expandAll([weeklyWednesday, secondSunday], WINDOW);
  assert.deepEqual(once, twice);
  const keys = once.map((s) => `${s.ruleId}:${s.eventDate}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('視野前進後，舊場次離開、新場次進入', () => {
  const thisWeek = expand(weeklyWednesday, WINDOW).map((s) => s.eventDate);
  const nextWeek = expand(weeklyWednesday, rollingWindow(parseDate('2026-08-09'))).map((s) => s.eventDate);
  assert.equal(nextWeek.includes(thisWeek[0]), false);
  assert.deepEqual(nextWeek.slice(0, 12), thisWeek.slice(1));
});

test('視野為空時不產生任何場次', () => {
  assert.deepEqual(expand(weeklyWednesday, []), []);
});

test('規則的週期轉成團契看得懂的中文，和後台下拉選單一致', () => {
  assert.equal(describeRule('FREQ=WEEKLY;BYDAY=SU'), '每週日');
  assert.equal(describeRule('FREQ=WEEKLY;BYDAY=WE'), '每週三');
  assert.equal(describeRule('FREQ=WEEKLY;BYDAY=SA'), '每週六');
  assert.equal(describeRule('FREQ=MONTHLY;BYDAY=SU;BYSETPOS=1'), '每月第一個週日');
  assert.equal(describeRule('FREQ=MONTHLY;BYDAY=SU;BYSETPOS=2'), '每月第二個週日');
  assert.equal(describeRule('FREQ=MONTHLY;BYDAY=SU;BYSETPOS=3'), '每月第三個週日');
  assert.equal(describeRule('FREQ=MONTHLY;BYDAY=SA;BYSETPOS=2'), '每月第二個週六');
  assert.equal(describeRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=SU'), '隔週日');
});

test('對照表沒有的週期直接顯示原始字串', () => {
  assert.equal(describeRule('FREQ=WEEKLY;BYDAY=MO'), 'FREQ=WEEKLY;BYDAY=MO');
});
