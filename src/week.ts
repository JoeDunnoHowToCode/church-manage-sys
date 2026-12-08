// 週報的時間骨架：主日邊界、週序、截稿時間、滾動視野。
// 所有日期都以 UTC 正午為基準運算，時區偏移與日光節約都不足以讓日期跨日。

export type IsoDate = string; // 'YYYY-MM-DD'

const DAY_MS = 86_400_000;

export const WINDOW_WEEKS = 13;

export function parseDate(iso: IsoDate): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

export function formatDate(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

// 該日期所屬週報的主日。一份週報涵蓋主日到下週六，所以取當日或之前最近的主日。
export function bulletinSunday(date: Date): Date {
  return addDays(date, -date.getUTCDay());
}

// 台灣沒有日光節約，固定比 UTC 快 8 小時。
export const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

// 某個時刻在台灣是哪一天，以該日 UTC 正午表示，跟 parseDate 的結果一致。
// UTC 正午加 8 小時仍在同一天，所以已經是日期的值傳進來不會變。
export function taipeiDate(at: Date): Date {
  return parseDate(formatDate(new Date(at.getTime() + TAIPEI_OFFSET_MS)));
}

// 正在編製中的週報主日：台灣的今天是主日就是今天，否則是下一個主日。
export function currentSunday(at: Date): Date {
  const today = taipeiDate(at);
  const dow = today.getUTCDay();
  return dow === 0 ? today : addDays(today, 7 - dow);
}

// ISO 8601 週序，即週報封面的「第 N 週」。
// 先移到該週的星期四再比對，因為 ISO 週的所屬年份由星期四決定。
export function isoWeek(date: Date): number {
  const thursday = toThursday(date);
  const firstThursday = toThursday(new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4, 12)));
  return 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
}

function toThursday(date: Date): Date {
  const mondayBased = (date.getUTCDay() + 6) % 7;
  return addDays(date, 3 - mondayBased);
}

// 截稿為該主日前的星期五。回傳本地時間字串，不帶時區。
export function deadlineFor(sunday: Date, hour = 18): string {
  const friday = addDays(sunday, -2);
  return `${formatDate(friday)}T${String(hour).padStart(2, '0')}:00`;
}

// 滾動視野：從編製中的主日起算，往前看 13 個主日。
export function rollingWindow(today: Date, weeks = WINDOW_WEEKS): Date[] {
  const start = currentSunday(today);
  return Array.from({ length: weeks }, (_, i) => addDays(start, i * 7));
}
