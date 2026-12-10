import { test } from 'node:test';
import assert from 'node:assert/strict';
import { get, openDb } from './db.ts';
import { seedSample } from './sample.ts';
import { addItem, fillRateForWeek, itemsForWeek, pendingUnits } from './repo.ts';
import { renderBulletin } from './render.ts';
import { currentSunday, formatDate, parseDate } from './week.ts';

const TODAY = parseDate('2026-09-30');
const SUNDAY = formatDate(currentSunday(TODAY));

async function seeded() {
  const db = await openDb(':memory:');
  await seedSample(db, TODAY);
  return db;
}

test('範例資料涵蓋週報上每一種區塊', async () => {
  const categories = new Set((await itemsForWeek(await seeded(), SUNDAY)).map((item) => item.category));
  for (const category of ['meeting', 'church', 'fellowship', 'presbytery', 'prayer']) {
    assert.ok(categories.has(category), category);
  }
});

test('範例週報排得出來，並示範暫停的寫法', async () => {
  const html = await renderBulletin(await seeded(), SUNDAY, '範例長老教會');
  assert.match(html, /課程暫停/);
  assert.match(html, /停車場標線/);
});

test('範例資料有已確認與未確認的單位，代填率算得出來', async () => {
  const db = await seeded();
  const pending = (await pendingUnits(db, SUNDAY)).map((unit) => unit.name);
  assert.equal(pending.includes('少年團契'), false);
  assert.equal(pending.includes('婦女團契'), true);
  assert.equal(pending.includes('教會'), false);
  assert.ok((await fillRateForWeek(db, SUNDAY)).member > 0);
});

test('團契消息會標出是哪個團契，內容已寫就不重複', async () => {
  const db = await seeded();
  const html = await renderBulletin(db, SUNDAY, '範例長老教會');
  assert.match(html, /夫婦團契：本主日晚上/);
  assert.equal(html.includes('教會：教會後停車場'), false);

  const scratch = await openDb(':memory:');
  await seedSample(scratch, TODAY);
  const couples = (await get<{ id: number }>(scratch, "SELECT id FROM unit WHERE name = '夫婦團契'"))!;
  await addItem(
    scratch,
    { unitId: couples.id, category: 'fellowship', startSunday: SUNDAY, endSunday: SUNDAY, body: '夫婦團契下週暫停一次' },
    { memberId: null, via: 'member' },
  );
  assert.equal((await renderBulletin(scratch, SUNDAY, '教會')).includes('夫婦團契：夫婦團契'), false);
});
