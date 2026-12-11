// 由重複規則生成時間骨架。規則只決定「什麼時候、在哪裡」，
// 主題與主理人一律由各單位逐筆填寫，因為同一個聚會每次的內容都不同。
// rrule 2.8.1 沒有 exports 欄位，Node 會解析到打包後的 CJS bundle，具名匯出偵測不到。
import rrulePackage from 'rrule';
const { RRule } = rrulePackage;
import { addDays, bulletinSunday, formatDate, parseDate, type IsoDate } from './week.ts';

export interface Rule {
  id: number;
  unitId: number;
  category: string;
  rrule: string; // RFC 5545 的 RRULE 內容，不含 DTSTART，例 'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=2'
  anchor: IsoDate; // 相當於 DTSTART，決定 INTERVAL 的相位
  defaultTime: string | null;
  defaultPlace: string | null;
}

export interface Skeleton {
  ruleId: number;
  unitId: number;
  category: string;
  eventDate: IsoDate;
  eventTime: string | null;
  place: string | null;
  sunday: IsoDate; // 所屬週報
}

// 展開單一規則在視野內的所有場次。
// 同一 (ruleId, eventDate) 只會出現一次，重跑不會產生重複項目。
export function expand(rule: Rule, window: Date[]): Skeleton[] {
  if (window.length === 0) return [];

  const sundays = new Set(window.map(formatDate));
  const first = window[0];
  const last = window[window.length - 1];

  const recurrence = new RRule({
    ...RRule.parseString(rule.rrule),
    dtstart: parseDate(rule.anchor),
  });

  // between() 預設不含端點，故左右各外推一天；視野最後一份週報涵蓋到主日後第六天。
  const occurrences = recurrence.between(addDays(first, -1), addDays(last, 7), false);

  return occurrences
    .map((occurrence) => ({
      ruleId: rule.id,
      unitId: rule.unitId,
      category: rule.category,
      eventDate: formatDate(occurrence),
      eventTime: rule.defaultTime,
      place: rule.defaultPlace,
      sunday: formatDate(bulletinSunday(occurrence)),
    }))
    .filter((skeleton) => sundays.has(skeleton.sunday));
}

export function expandAll(rules: Rule[], window: Date[]): Skeleton[] {
  return rules.flatMap((rule) => expand(rule, window));
}

// 規則週期的中文說明，和後台「重複規則」下拉選單的選項一致。不在表裡的就顯示原始字串。
const RULE_LABELS: Record<string, string> = {
  'FREQ=WEEKLY;BYDAY=SU': '每週日',
  'FREQ=WEEKLY;BYDAY=WE': '每週三',
  'FREQ=WEEKLY;BYDAY=SA': '每週六',
  'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=1': '每月第一個週日',
  'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=2': '每月第二個週日',
  'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=3': '每月第三個週日',
  'FREQ=MONTHLY;BYDAY=SA;BYSETPOS=2': '每月第二個週六',
  'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU': '隔週日',
};

export function describeRule(rrule: string): string {
  return RULE_LABELS[rrule] ?? rrule;
}
