// 節期推算。教會年曆由復活節日期算出，總會的奉獻與紀念主日照月份落在固定序位的主日。
// 這裡產生的一律是預設值，幹事在後台改過的會標成 local 並優先採用。
import { addDays, formatDate, parseDate, type IsoDate } from './week.ts';

export type OccasionSource = 'liturgical' | 'pct';

export interface Occasion {
  name: string;
  source: OccasionSource;
}

// 各月的奉獻主日名稱，依台灣基督長老教會總會行事曆。
const OFFERING_SUNDAYS: Record<number, string> = {
  1: '國內外宣道奉獻主日',
  2: '原住民事工奉獻主日',
  3: '台南神學院奉獻主日',
  4: '大眾傳播中心奉獻主日',
  5: '玉山神學院奉獻主日',
  6: '總會事工奉獻主日',
  7: '文字傳道奉獻主日',
  8: '教會與社會奉獻主日',
  9: '聖經學院奉獻主日',
  10: '教會教育事工奉獻主日',
  11: '台灣神學院奉獻主日',
  12: '普世聖經紀念主日',
};

const MEMORIAL_SUNDAYS: Record<number, string> = {
  3: '婦女紀念主日',
  5: '青年紀念主日',
  7: '社福紀念主日',
  8: '聖樂紀念主日',
  10: '松年紀念主日',
};

// 奉獻主日落在該月第三個主日，十二月是第二個。
// 這個序位是比對 2026 年行事曆歸納出來的，尚未跨年度驗證，所以一律可覆寫。
function offeringPosition(month: number): number {
  return month === 12 ? 2 : 3;
}

// 復活節日期，Gregorian 曆的匿名演算法。
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const total = h + l - 7 * m + 114;
  return new Date(Date.UTC(year, Math.floor(total / 31) - 1, (total % 31) + 1, 12));
}

// 該主日在當月是第幾個主日。
export function sundayPosition(sunday: Date): number {
  return Math.floor((sunday.getUTCDate() - 1) / 7) + 1;
}

function liturgicalOccasion(sunday: Date): string | null {
  const year = sunday.getUTCFullYear();
  const iso = formatDate(sunday);
  const easter = easterSunday(year);

  const fixed = new Map<string, string>([
    [formatDate(addDays(easter, -7)), '棕枝主日'],
    [formatDate(easter), '復活節主日'],
    [formatDate(addDays(easter, 49)), '聖靈降臨節主日'],
  ]);
  const matched = fixed.get(iso);
  if (matched) return matched;

  // 待降節第四主日是聖誕節前最後一個主日；聖誕節當天若逢主日則另計。
  const christmas = new Date(Date.UTC(year, 11, 25, 12));
  if (christmas.getUTCDay() === 0 && iso === formatDate(christmas)) return '聖誕主日';
  const advent4 = addDays(christmas, -(christmas.getUTCDay() === 0 ? 7 : christmas.getUTCDay()));
  const ordinals = ['第一', '第二', '第三', '第四'];
  for (let back = 0; back < 4; back += 1) {
    if (iso === formatDate(addDays(advent4, -7 * back))) {
      return `待降節${ordinals[3 - back]}主日`;
    }
  }
  return null;
}

function pctOccasion(date: Date): string | null {
  const month = date.getUTCMonth() + 1;
  const position = sundayPosition(date);
  if (position === offeringPosition(month)) return OFFERING_SUNDAYS[month];
  if (position === 1 && MEMORIAL_SUNDAYS[month]) return MEMORIAL_SUNDAYS[month];
  return null;
}

// 節期與總會行事曆會撞，例如 2026-12-13 同時是待降節第三主日與普世聖經紀念主日。
// 實際週報兩者都會印出來，所以並列而不是擇一，節期排在前面。
export function occasionFor(sunday: IsoDate): Occasion | null {
  const date = parseDate(sunday);
  const liturgical = liturgicalOccasion(date);
  const pct = pctOccasion(date);

  if (liturgical && pct) return { name: `${liturgical}．${pct}`, source: 'liturgical' };
  if (liturgical) return { name: liturgical, source: 'liturgical' };
  if (pct) return { name: pct, source: 'pct' };
  return null;
}
