// 資料存取。每個函式都對應一個週報流程上的動作，不做通用 ORM。
import { type Db, bool, now } from './db.ts';
import { deadlineFor, formatDate, isoWeek, parseDate, type IsoDate } from './week.ts';
import { expandAll, type Rule } from './skeleton.ts';
import { occasionFor } from './calendar.ts';

export interface Unit {
  id: number;
  name: string;
  category: 'fellowship' | 'ministry' | 'church';
}

export interface Item {
  id: number;
  unitId: number;
  unitName: string;
  category: string;
  eventDate: IsoDate | null;
  eventTime: string | null;
  place: string | null;
  topic: string | null;
  leader: string | null;
  body: string | null;
  startSunday: IsoDate;
  endSunday: IsoDate;
  sortOrder: number;
  ruleId: number | null;
  updatedAt: string;
}

// 補齊視野內的 week 列。已存在的不動，避免蓋掉幹事改過的節期。
export function ensureWeeks(db: Db, window: Date[]): number {
  const insert = db.prepare(
    `INSERT INTO week (sunday, seq, deadline_at) VALUES (?, ?, ?)
     ON CONFLICT(sunday) DO NOTHING`,
  );
  let added = 0;
  for (const sunday of window) {
    const result = insert.run(formatDate(sunday), isoWeek(sunday), deadlineFor(sunday));
    added += result.changes;
  }
  return added;
}

export function addUnit(db: Db, name: string, category: Unit['category']): number {
  const result = db
    .prepare('INSERT INTO unit (name, category) VALUES (?, ?)')
    .run(name, category);
  return Number(result.lastInsertRowid);
}

export function listUnits(db: Db): Unit[] {
  return db
    .prepare('SELECT id, name, category FROM unit WHERE active = 1 ORDER BY id')
    .all() as unknown as Unit[];
}

export function addRule(db: Db, rule: Omit<Rule, 'id'>): number {
  const result = db
    .prepare(
      `INSERT INTO rule (unit_id, category, rrule, anchor, default_time, default_place)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      rule.unitId,
      rule.category,
      rule.rrule,
      rule.anchor,
      rule.defaultTime,
      rule.defaultPlace,
    );
  return Number(result.lastInsertRowid);
}

export function activeRules(db: Db): Rule[] {
  const rows = db
    .prepare(
      `SELECT id, unit_id AS unitId, category, rrule, anchor,
              default_time AS defaultTime, default_place AS defaultPlace
       FROM rule WHERE active = 1 ORDER BY id`,
    )
    .all() as unknown as Rule[];
  return rows;
}

// 把規則展開成骨架寫入。唯一索引擋掉重複，所以這個動作可以重跑。
export function syncSkeletons(db: Db, window: Date[]): number {
  const skeletons = expandAll(activeRules(db), window);
  const insert = db.prepare(
    `INSERT INTO item
       (unit_id, category, event_date, event_time, place,
        start_sunday, end_sunday, rule_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(rule_id, event_date) WHERE rule_id IS NOT NULL DO NOTHING`,
  );
  const stamp = now();
  let inserted = 0;
  for (const s of skeletons) {
    const result = insert.run(
      s.unitId,
      s.category,
      s.eventDate,
      s.eventTime,
      s.place,
      s.sunday,
      s.sunday,
      s.ruleId,
      stamp,
    );
    inserted += result.changes;
  }
  return inserted;
}

// 某一週要印出來的所有項目，含跨週生效的公告。
export function itemsForWeek(db: Db, sunday: IsoDate): Item[] {
  return db
    .prepare(
      `SELECT i.id, i.unit_id AS unitId, u.name AS unitName, i.category,
              i.event_date AS eventDate, i.event_time AS eventTime, i.place,
              i.topic, i.leader, i.body,
              i.start_sunday AS startSunday, i.end_sunday AS endSunday,
              i.sort_order AS sortOrder, i.rule_id AS ruleId, i.updated_at AS updatedAt
       FROM item i JOIN unit u ON u.id = i.unit_id
       WHERE ? BETWEEN i.start_sunday AND i.end_sunday
       ORDER BY i.category, i.sort_order, i.event_date, i.id`,
    )
    .all(sunday) as unknown as Item[];
}

export function updateItem(
  db: Db,
  id: number,
  fields: Partial<Pick<Item, 'topic' | 'leader' | 'body' | 'eventTime' | 'place' | 'endSunday'>>,
  memberId: number | null,
): void {
  const columns: Record<string, string> = {
    topic: 'topic',
    leader: 'leader',
    body: 'body',
    eventTime: 'event_time',
    place: 'place',
    endSunday: 'end_sunday',
  };
  const entries = Object.entries(fields).filter(([key]) => key in columns);
  if (entries.length === 0) return;
  const assignments = entries.map(([key]) => `${columns[key]} = ?`).join(', ');
  db.prepare(`UPDATE item SET ${assignments}, updated_at = ?, updated_by = ? WHERE id = ?`).run(
    ...entries.map(([, value]) => value ?? null),
    now(),
    memberId,
    id,
  );
}

export function confirmWeek(db: Db, sunday: IsoDate, unitId: number, memberId: number | null): void {
  db.prepare(
    `INSERT INTO confirmation (sunday, unit_id, confirmed_at, confirmed_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sunday, unit_id) DO UPDATE SET confirmed_at = excluded.confirmed_at,
                                                confirmed_by = excluded.confirmed_by`,
  ).run(sunday, unitId, now(), memberId);
}

// 尚未確認的單位。週四催稿與幹事的待辦清單都用這個。
export function pendingUnits(db: Db, sunday: IsoDate): Unit[] {
  return db
    .prepare(
      `SELECT u.id, u.name, u.category FROM unit u
       WHERE u.active = 1
         AND NOT EXISTS (SELECT 1 FROM confirmation c
                         WHERE c.sunday = ? AND c.unit_id = u.id)
       ORDER BY u.id`,
    )
    .all(sunday) as unknown as Unit[];
}

// 上次產生週報之後被改過的項目。幹事只需要審這些。
// 從時間戳推導而非布林旗標，這樣不需要每週重置任何狀態。
export function changedSince(db: Db, sunday: IsoDate): Item[] {
  const week = db.prepare('SELECT generated_at FROM week WHERE sunday = ?').get(sunday) as
    | { generated_at: string | null }
    | undefined;
  const since = week?.generated_at;
  if (!since) return itemsForWeek(db, sunday);
  return itemsForWeek(db, sunday).filter((item) => item.updatedAt > since);
}

export function markGenerated(db: Db, sunday: IsoDate): void {
  db.prepare('UPDATE week SET generated_at = ?, locked = ? WHERE sunday = ?').run(
    now(),
    bool(true),
    sunday,
  );
}

export function weekSeq(db: Db, sunday: IsoDate): number {
  const row = db.prepare('SELECT seq FROM week WHERE sunday = ?').get(sunday) as
    | { seq: number }
    | undefined;
  return row?.seq ?? isoWeek(parseDate(sunday));
}

export interface Member {
  id: number;
  lineUserId: string;
  displayName: string;
  unitId: number | null;
  unitName: string | null;
  role: 'contributor' | 'secretary' | 'pastor';
}

export function addMember(
  db: Db,
  lineUserId: string,
  displayName: string,
  unitId: number | null,
  role: Member['role'],
): number {
  const result = db
    .prepare(
      `INSERT INTO member (line_user_id, display_name, unit_id, role) VALUES (?, ?, ?, ?)
       ON CONFLICT(line_user_id) DO UPDATE SET display_name = excluded.display_name,
                                               unit_id = excluded.unit_id,
                                               role = excluded.role`,
    )
    .run(lineUserId, displayName, unitId, role);
  return Number(result.lastInsertRowid);
}

export function memberByLineId(db: Db, lineUserId: string): Member | null {
  const row = db
    .prepare(
      `SELECT m.id, m.line_user_id AS lineUserId, m.display_name AS displayName,
              m.unit_id AS unitId, u.name AS unitName, m.role
       FROM member m LEFT JOIN unit u ON u.id = m.unit_id
       WHERE m.line_user_id = ? AND m.active = 1`,
    )
    .get(lineUserId) as unknown as Member | undefined;
  return row ?? null;
}

export function listMembers(db: Db): Member[] {
  return db
    .prepare(
      `SELECT m.id, m.line_user_id AS lineUserId, m.display_name AS displayName,
              m.unit_id AS unitId, u.name AS unitName, m.role
       FROM member m LEFT JOIN unit u ON u.id = m.unit_id
       WHERE m.active = 1 ORDER BY m.id`,
    )
    .all() as unknown as Member[];
}

// 某單位在視野內的所有項目，依週分組用。
export function itemsForUnit(db: Db, unitId: number, from: IsoDate, to: IsoDate): Item[] {
  return db
    .prepare(
      `SELECT i.id, i.unit_id AS unitId, u.name AS unitName, i.category,
              i.event_date AS eventDate, i.event_time AS eventTime, i.place,
              i.topic, i.leader, i.body,
              i.start_sunday AS startSunday, i.end_sunday AS endSunday,
              i.sort_order AS sortOrder, i.rule_id AS ruleId, i.updated_at AS updatedAt
       FROM item i JOIN unit u ON u.id = i.unit_id
       WHERE i.unit_id = ? AND i.end_sunday >= ? AND i.start_sunday <= ?
       ORDER BY i.start_sunday, i.sort_order, i.id`,
    )
    .all(unitId, from, to) as unknown as Item[];
}

export function addItem(
  db: Db,
  item: {
    unitId: number;
    category: string;
    startSunday: IsoDate;
    endSunday: IsoDate;
    eventDate?: IsoDate | null;
    eventTime?: string | null;
    place?: string | null;
    topic?: string | null;
    leader?: string | null;
    body?: string | null;
  },
  memberId: number | null,
): number {
  const result = db
    .prepare(
      `INSERT INTO item (unit_id, category, event_date, event_time, place, topic, leader, body,
                         start_sunday, end_sunday, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      item.unitId,
      item.category,
      item.eventDate ?? null,
      item.eventTime ?? null,
      item.place ?? null,
      item.topic ?? null,
      item.leader ?? null,
      item.body ?? null,
      item.startSunday,
      item.endSunday,
      now(),
      memberId,
    );
  return Number(result.lastInsertRowid);
}

export function deleteItem(db: Db, id: number, unitId: number): boolean {
  // 只能刪自己單位的，而且規則生成的骨架不給刪，避免下次同步又長回來造成困惑。
  const result = db
    .prepare('DELETE FROM item WHERE id = ? AND unit_id = ? AND rule_id IS NULL')
    .run(id, unitId);
  return result.changes > 0;
}

export function weekRow(db: Db, sunday: IsoDate) {
  return db.prepare('SELECT * FROM week WHERE sunday = ?').get(sunday) as
    | { sunday: string; seq: number; occasion: string | null; deadline_at: string; locked: number }
    | undefined;
}

export function isLocked(db: Db, sunday: IsoDate): boolean {
  return (weekRow(db, sunday)?.locked ?? 0) === 1;
}

// 補上節期預設值。幹事改過的（來源為 local）不動。
export function applyOccasions(db: Db, window: Date[]): number {
  const update = db.prepare(
    `UPDATE week SET occasion = ?, occasion_source = ?
     WHERE sunday = ? AND (occasion_source IS NULL OR occasion_source != 'local')`,
  );
  let applied = 0;
  for (const date of window) {
    const sunday = formatDate(date);
    const occasion = occasionFor(sunday);
    if (!occasion) continue;
    applied += update.run(occasion.name, occasion.source, sunday).changes;
  }
  return applied;
}

export function setOccasion(db: Db, sunday: IsoDate, name: string): void {
  db.prepare("UPDATE week SET occasion = ?, occasion_source = 'local' WHERE sunday = ?").run(
    name,
    sunday,
  );
}
