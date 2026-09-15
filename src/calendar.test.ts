import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate } from './week.ts';
import { easterSunday, occasionFor, sundayPosition } from './calendar.ts';

test('復活節日期符合已知年份', () => {
  assert.equal(formatDate(easterSunday(2024)), '2024-03-31');
  assert.equal(formatDate(easterSunday(2025)), '2025-04-20');
  assert.equal(formatDate(easterSunday(2026)), '2026-04-05');
  assert.equal(formatDate(easterSunday(2027)), '2027-03-28');
});

test('復活節一定落在主日', () => {
  for (let year = 2026; year <= 2040; year += 1) {
    assert.equal(easterSunday(year).getUTCDay(), 0, String(year));
  }
});

test('教會年曆由復活節推出', () => {
  assert.equal(occasionFor('2026-03-29')?.name, '棕枝主日');
  assert.equal(occasionFor('2026-04-05')?.name, '復活節主日');
  assert.equal(occasionFor('2026-05-24')?.name, '聖靈降臨節主日');
});

test('待降節四個主日連續且緊接聖誕節', () => {
  assert.equal(occasionFor('2026-11-29')?.name, '待降節第一主日');
  assert.equal(occasionFor('2026-12-06')?.name, '待降節第二主日');
  // 12/13 同時是普世聖經紀念主日，並列行為另有一個測試。
  assert.match(occasionFor('2026-12-13')?.name ?? '', /^待降節第三主日/);
  assert.equal(occasionFor('2026-12-20')?.name, '待降節第四主日');
});

test('總會奉獻主日對得上 2026 年行事曆', () => {
  // 基準值取自總會公布的 2026 年行事曆。
  const expected: [string, string][] = [
    ['2026-01-18', '國內外宣道奉獻主日'],
    ['2026-02-15', '原住民事工奉獻主日'],
    ['2026-03-15', '台南神學院奉獻主日'],
    ['2026-04-19', '大眾傳播中心奉獻主日'],
    ['2026-05-17', '玉山神學院奉獻主日'],
    ['2026-06-21', '總會事工奉獻主日'],
    ['2026-07-19', '文字傳道奉獻主日'],
    ['2026-08-16', '教會與社會奉獻主日'],
    ['2026-09-20', '聖經學院奉獻主日'],
    ['2026-10-18', '教會教育事工奉獻主日'],
    ['2026-11-15', '台灣神學院奉獻主日'],
  ];
  for (const [sunday, name] of expected) {
    assert.equal(occasionFor(sunday)?.name, name, sunday);
  }
});

test('紀念主日對得上 2026 年行事曆', () => {
  assert.equal(occasionFor('2026-03-01')?.name, '婦女紀念主日');
  assert.equal(occasionFor('2026-05-03')?.name, '青年紀念主日');
  assert.equal(occasionFor('2026-07-05')?.name, '社福紀念主日');
  assert.equal(occasionFor('2026-08-02')?.name, '聖樂紀念主日');
  assert.equal(occasionFor('2026-10-04')?.name, '松年紀念主日');
});

test('教會年曆優先於總會行事曆', () => {
  // 2026-03-15 同時是台南神學院奉獻主日與該月第三個主日，沒有節期衝突；
  // 若某年兩者重疊，應該採用節期。
  const sunday = formatDate(easterSunday(2026));
  assert.equal(occasionFor(sunday)?.source, 'liturgical');
});

test('沒有指定的主日不強加名目', () => {
  assert.equal(occasionFor('2026-08-09'), null);
  assert.equal(occasionFor('2026-08-23'), null);
});

test('月中序位計算正確', () => {
  assert.equal(sundayPosition(new Date(Date.UTC(2026, 7, 2, 12))), 1);
  assert.equal(sundayPosition(new Date(Date.UTC(2026, 7, 16, 12))), 3);
  assert.equal(sundayPosition(new Date(Date.UTC(2026, 7, 30, 12))), 5);
});

test('節期與總會行事曆同日時並列，節期在前', () => {
  assert.equal(occasionFor('2026-12-13')?.name, '待降節第三主日．普世聖經紀念主日');
  assert.equal(occasionFor('2026-12-13')?.source, 'liturgical');
});
