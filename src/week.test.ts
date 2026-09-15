// 基準值取自範例長老教會 2026/08/02 第 31 週週報實體樣本。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  bulletinSunday,
  currentSunday,
  deadlineFor,
  formatDate,
  isoWeek,
  parseDate,
  rollingWindow,
} from './week.ts';

const SUNDAY = '2026-08-02';

test('週序與樣本週報封面一致', () => {
  assert.equal(isoWeek(parseDate(SUNDAY)), 31);
});

test('週三聚會歸入當週主日的週報', () => {
  // 樣本 p6 的禮拜三禮拜為 8/05，印在 8/02 這份週報裡。
  assert.equal(formatDate(bulletinSunday(parseDate('2026-08-05'))), SUNDAY);
});

test('週報涵蓋主日到下週六', () => {
  assert.equal(formatDate(bulletinSunday(parseDate('2026-08-08'))), SUNDAY);
  assert.equal(formatDate(bulletinSunday(parseDate('2026-08-09'))), '2026-08-09');
});

test('主日當天編製的是當天的週報', () => {
  assert.equal(formatDate(currentSunday(parseDate(SUNDAY))), SUNDAY);
});

test('主日之後編製的是下一份週報', () => {
  assert.equal(formatDate(currentSunday(parseDate('2026-08-03'))), '2026-08-09');
  assert.equal(formatDate(currentSunday(parseDate('2026-08-01'))), SUNDAY);
});

test('截稿為主日前的星期五', () => {
  const deadline = deadlineFor(parseDate(SUNDAY));
  assert.equal(deadline, '2026-07-31T18:00');
  assert.equal(parseDate(deadline.slice(0, 10)).getUTCDay(), 5);
});

test('滾動視野為 13 個連續主日', () => {
  const window = rollingWindow(parseDate('2026-08-03'));
  assert.equal(window.length, 13);
  assert.equal(formatDate(window[0]), '2026-08-09');
  assert.equal(formatDate(window[12]), '2026-11-01');
  for (const sunday of window) assert.equal(sunday.getUTCDay(), 0);
});

test('視野每週前進一格', () => {
  const thisWeek = rollingWindow(parseDate('2026-08-03'));
  const nextWeek = rollingWindow(parseDate('2026-08-10'));
  assert.deepEqual(nextWeek.slice(0, 12).map(formatDate), thisWeek.slice(1).map(formatDate));
});

test('跨日光節約時期日期不漂移', () => {
  // 台灣不用日光節約，但執行環境可能在任何時區，日期運算不該受影響。
  const beforeDst = parseDate('2026-03-08');
  assert.equal(formatDate(addDays(beforeDst, 1)), '2026-03-09');
  assert.equal(formatDate(addDays(parseDate('2026-11-01'), -1)), '2026-10-31');
});
