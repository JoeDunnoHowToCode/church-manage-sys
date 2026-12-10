// 範例資料：取自 2026/08/02 第 31 週週報的實際內容，日期挪到給定日期的滾動視野內。
// 人名一律換成職稱，地址與家庭資訊拿掉。只用於本機展示與測試。
import type { Db } from './db.ts';
import {
  ADMIN,
  type Actor,
  addItem,
  addRule,
  addUnit,
  confirmWeek,
  itemsForWeek,
  refreshWindow,
  setPlaceholder,
  updateItem,
} from './repo.ts';
import { formatDate, rollingWindow } from './week.ts';

const MEMBER: Actor = { memberId: null, via: 'member' };

export async function seedSample(db: Db, today: Date): Promise<void> {
  const window = rollingWindow(today);
  const weeks = window.map(formatDate);
  const thisWeek = weeks[0];

  const church = await addUnit(db, '教會', 'church');
  const prayerMeeting = await addUnit(db, '早禱會', 'ministry');
  const kids = await addUnit(db, '兒童主日學', 'ministry');
  const adults = await addUnit(db, '成人主日學', 'ministry');
  const youth = await addUnit(db, '少年團契', 'fellowship');
  const choir = await addUnit(db, '聖歌隊', 'ministry');
  await addUnit(db, '婦女團契', 'fellowship');
  const couples = await addUnit(db, '夫婦團契', 'fellowship');
  const seniors = await addUnit(db, '松年團契', 'fellowship');

  const weekly = (unitId: number, day: string, time: string, place: string | null) =>
    addRule(db, {
      unitId,
      category: 'meeting',
      rrule: `FREQ=WEEKLY;BYDAY=${day}`,
      anchor: thisWeek,
      defaultTime: time,
      defaultPlace: place,
    });
  await weekly(prayerMeeting, 'SU', '09:00', '主堂');
  await weekly(kids, 'SU', '10:00', null);
  await weekly(adults, 'SU', '11:10', '副堂');
  await weekly(youth, 'SU', '12:30', '三樓大教室');
  await weekly(choir, 'SA', '20:30', '副堂');
  await refreshWindow(db, window);

  // 本週已由各單位填好的場次，示範主題、主理與暫停的寫法。早禱會與兒童主日學刻意留白。
  const fill = async (unitId: number, fields: { topic?: string; leader?: string }) => {
    const skeleton = (await itemsForWeek(db, thisWeek)).find((item) => item.unitId === unitId && item.ruleId !== null);
    if (skeleton) await updateItem(db, skeleton.id, fields, MEMBER);
  };
  await fill(youth, { topic: '八八節', leader: '青年同工' });
  await fill(adults, { topic: '父親節愛餐，課程暫停' });
  await fill(choir, { topic: '練唱', leader: '指揮老師' });

  const message = (unitId: number, category: string, from: number, to: number, body: string, actor: Actor) =>
    addItem(db, { unitId, category, startSunday: weeks[from], endSunday: weeks[to], body }, actor);
  await message(church, 'church', 0, 3, '教會後停車場標線已重新劃記，請依區域及格線停放。格位 18 至 22 為友善區，請禮讓長者及行動不便者使用。', ADMIN);
  await message(church, 'church', 0, 1, '暫放教會冰箱的物品請貼標籤，註明姓名、電話及放入日期，暫放期限兩週。', ADMIN);
  await message(church, 'presbytery', 0, 2, '高雄中會舉辦聖經導覽講座（以斯拉記、尼希米記、以斯帖記），費用 100 元含午餐，歡迎報名。', ADMIN);
  await message(church, 'prayer', 0, 12, '為教會肢體（身體不適、生病、住院、安養院）求主保守看顧。', ADMIN);
  await message(church, 'prayer', 0, 12, '為第三代教堂 B、C 棟整修工程平安順利進行。', ADMIN);
  await message(couples, 'fellowship', 0, 0, '本主日晚上 7:30 舉行家庭聚會，欲同行者請於 7:10 在教會中庭集合出發。', MEMBER);
  await message(seniors, 'fellowship', 0, 3, '公告明年度會員名單，請會員參閱公佈欄。', MEMBER);

  await confirmWeek(db, thisWeek, youth, null);
  await confirmWeek(db, thisWeek, adults, null);
}
