// 資料存取。每個函式都對應一個週報流程上的動作，不做通用 ORM。
import type { Transaction } from '@libsql/client';
import { type Db, type Exec, all, bool, get, now, run } from './db.ts';
import { TAIPEI_OFFSET_MS, addDays, deadlineFor, formatDate, isoWeek, parseDate, taipeiDate, type IsoDate } from './week.ts';
import { expand, expandAll, type Rule } from './skeleton.ts';
import { occasionFor } from './calendar.ts';

export interface Unit {
  id: number;
  name: string;
  category: 'fellowship' | 'ministry' | 'church';
}

export type Via = 'system' | 'member' | 'admin';

export interface Actor {
  memberId: number | null;
  via: Via;
}

export const ADMIN: Actor = { memberId: null, via: 'admin' };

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
  updatedVia: Via;
  filledVia: 'member' | 'admin' | null;
}

const ITEM_COLUMNS = `i.id, i.unit_id AS unitId, u.name AS unitName, i.category,
  i.event_date AS eventDate, i.event_time AS eventTime, i.place,
  i.topic, i.leader, i.body,
  i.start_sunday AS startSunday, i.end_sunday AS endSunday,
  i.sort_order AS sortOrder, i.rule_id AS ruleId, i.updated_at AS updatedAt,
  i.updated_via AS updatedVia, i.filled_via AS filledVia`;

// 分區塊授權：團契與事工只能發自己的聚會與團契消息，本會、教界、代禱屬於教會層級。
export function allowedCategories(unitCategory: Unit['category']): string[] {
  return unitCategory === 'church'
    ? ['meeting', 'church', 'fellowship', 'presbytery', 'prayer']
    : ['meeting', 'fellowship'];
}

// 補齊視野內的 week 列。已存在的不動，避免蓋掉幹事改過的節期。
export async function ensureWeeks(db: Db, window: Date[]): Promise<number> {
  let added = 0;
  for (const sunday of window) {
    const result = await run(
      db,
      `INSERT INTO week (sunday, seq, deadline_at) VALUES (?, ?, ?)
       ON CONFLICT(sunday) DO NOTHING`,
      formatDate(sunday),
      isoWeek(sunday),
      deadlineFor(sunday),
    );
    added += result.changes;
  }
  return added;
}

// 同名的單位已存在（包括停用的）就更新分類並恢復使用，讓停用後能用原名重新新增。
export async function addUnit(db: Db, name: string, category: Unit['category']): Promise<number> {
  const row = (await get<{ id: number }>(
    db,
    `INSERT INTO unit (name, category) VALUES (?, ?)
     ON CONFLICT(name) DO UPDATE SET category = excluded.category, active = 1
     RETURNING id`,
    name,
    category,
  ))!;
  return row.id;
}

// 停用而不刪除：過去的週報與代填率還要查得到這個單位。它的規則一併停用並清理空白場次。
// 回傳刪除的場次筆數；沒有這個單位時回傳 null。
export async function deactivateUnit(db: Db, id: number, at = new Date()): Promise<number | null> {
  return inTransaction(db, async (tx) => {
    if ((await run(tx, 'UPDATE unit SET active = 0 WHERE id = ?', id)).changes === 0) return null;
    const rules = await all<{ id: number }>(tx, 'SELECT id FROM rule WHERE unit_id = ? AND active = 1', id);
    let removed = 0;
    for (const rule of rules) {
      await run(tx, 'UPDATE rule SET active = 0 WHERE id = ?', rule.id);
      removed += await removeUntouchedSkeletons(tx, rule.id, at);
    }
    return removed;
  });
}

// 沒有這筆資料時 fn 回傳 null，交易照樣退回，不留下任何改動。
async function inTransaction<T>(db: Db, fn: (tx: Transaction) => Promise<T | null>): Promise<T | null> {
  const tx = await db.transaction('write');
  try {
    const result = await fn(tx);
    if (result === null) await tx.rollback();
    else await tx.commit();
    return result;
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function listUnits(db: Db): Promise<Unit[]> {
  return all<Unit>(db, 'SELECT id, name, category FROM unit WHERE active = 1 ORDER BY id');
}

export async function unitById(db: Db, id: number): Promise<Unit | null> {
  return (await get<Unit>(db, 'SELECT id, name, category FROM unit WHERE id = ? AND active = 1', id)) ?? null;
}

export async function addRule(db: Db, rule: Omit<Rule, 'id'>): Promise<number> {
  const result = await run(
    db,
    `INSERT INTO rule (unit_id, category, rrule, anchor, default_time, default_place)
     VALUES (?, ?, ?, ?, ?, ?)`,
    rule.unitId,
    rule.category,
    rule.rrule,
    rule.anchor,
    rule.defaultTime,
    rule.defaultPlace,
  );
  return result.lastInsertRowid;
}

// 停用規則，並刪掉它已經產生、但還沒截稿也從沒有人動過的空白場次（D4-A），
// 否則那些場次會照樣印在週報上。回傳刪除的筆數；沒有這條規則時回傳 null。
export async function deactivateRule(db: Db, id: number, at = new Date()): Promise<number | null> {
  return inTransaction(db, async (tx) => {
    if ((await run(tx, 'UPDATE rule SET active = 0 WHERE id = ?', id)).changes === 0) return null;
    return removeUntouchedSkeletons(tx, id, at);
  });
}

// updated_via 仍是 system 代表團契與幹事都沒改過任何欄位；改過的一律保留。
async function removeUntouchedSkeletons(db: Exec, ruleId: number, at: Date): Promise<number> {
  const untouched = await all<{ id: number; sunday: IsoDate }>(
    db,
    "SELECT id, start_sunday AS sunday FROM item WHERE rule_id = ? AND updated_via = 'system'",
    ruleId,
  );
  let removed = 0;
  for (const item of untouched) {
    if (await isLocked(db, item.sunday, at)) continue;
    removed += (await run(db, 'DELETE FROM item WHERE id = ?', item.id)).changes;
  }
  return removed;
}

export type RuleFields = Pick<Rule, 'rrule' | 'anchor' | 'defaultTime' | 'defaultPlace'>;

export interface RuleUpdate {
  removed: number; // 刪掉的空白場次
  added: number; // 照新規則產生的場次
  stranded: number; // 已有人填內容、但日期不在新週期上的場次，留給幹事處理
}

// 修改規則，並重整還沒截稿的場次：沒人動過的空白場次刪掉，再照新規則重新產生。
// 沒有這條規則或已停用時回傳 null。
export async function updateRule(
  db: Db,
  id: number,
  fields: RuleFields,
  window: Date[],
  at = new Date(),
): Promise<RuleUpdate | null> {
  return inTransaction(db, async (tx) => {
    const before = await get<{ defaultTime: string | null; defaultPlace: string | null }>(
      tx,
      'SELECT default_time AS defaultTime, default_place AS defaultPlace FROM rule WHERE id = ? AND active = 1',
      id,
    );
    if (!before) return null;
    await run(
      tx,
      'UPDATE rule SET rrule = ?, anchor = ?, default_time = ?, default_place = ? WHERE id = ?',
      fields.rrule,
      fields.anchor,
      fields.defaultTime,
      fields.defaultPlace,
      id,
    );
    const removed = await removeUntouchedSkeletons(tx, id, at);
    // 已截稿或已出刊的週一律不動，所以只在還沒截稿的週裡重新產生。
    const open: Date[] = [];
    for (const sunday of window) if (!(await isLocked(tx, formatDate(sunday), at))) open.push(sunday);
    const rule = (await activeRules(tx)).find((r) => r.id === id)!;
    const scheduled = new Set(expand(rule, open).map((s) => s.eventDate));
    // 有人填過的場次：時間、地點還是舊預設就換成新的；個別改過的是特例，不動。
    const filled = await all<{ id: number; sunday: IsoDate; eventDate: IsoDate }>(
      tx,
      'SELECT id, start_sunday AS sunday, event_date AS eventDate FROM item WHERE rule_id = ?',
      id,
    );
    let stranded = 0;
    for (const item of filled) {
      if (await isLocked(tx, item.sunday, at)) continue;
      if (!scheduled.has(item.eventDate)) stranded += 1;
      await run(tx, 'UPDATE item SET event_time = ? WHERE id = ? AND event_time IS ?', fields.defaultTime, item.id, before.defaultTime);
      await run(tx, 'UPDATE item SET place = ? WHERE id = ? AND place IS ?', fields.defaultPlace, item.id, before.defaultPlace);
    }
    return { removed, added: await syncSkeletons(tx, open), stranded };
  });
}

export async function activeRules(db: Exec): Promise<Rule[]> {
  return all<Rule>(
    db,
    `SELECT r.id, r.unit_id AS unitId, r.category, r.rrule, r.anchor,
            r.default_time AS defaultTime, r.default_place AS defaultPlace
     FROM rule r JOIN unit u ON u.id = r.unit_id
     WHERE r.active = 1 AND u.active = 1 ORDER BY r.id`,
  );
}

// 把規則展開成骨架寫入。唯一索引擋掉重複，所以這個動作可以重跑。
export async function syncSkeletons(db: Exec, window: Date[]): Promise<number> {
  const skeletons = expandAll(await activeRules(db), window);
  const stamp = now();
  let inserted = 0;
  for (const s of skeletons) {
    const result = await run(
      db,
      `INSERT INTO item
         (unit_id, category, event_date, event_time, place,
          start_sunday, end_sunday, rule_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(rule_id, event_date) WHERE rule_id IS NOT NULL DO NOTHING`,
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
export async function itemsForWeek(db: Db, sunday: IsoDate): Promise<Item[]> {
  return all<Item>(
    db,
    `SELECT ${ITEM_COLUMNS}
     FROM item i JOIN unit u ON u.id = i.unit_id
     WHERE ? BETWEEN i.start_sunday AND i.end_sunday
     ORDER BY i.category, i.sort_order, i.event_date, i.id`,
    sunday,
  );
}

// 某單位在一段期間內出現的所有項目。
export async function itemsForUnit(db: Db, unitId: number, from: IsoDate, to: IsoDate): Promise<Item[]> {
  return all<Item>(
    db,
    `SELECT ${ITEM_COLUMNS}
     FROM item i JOIN unit u ON u.id = i.unit_id
     WHERE i.unit_id = ? AND i.end_sunday >= ? AND i.start_sunday <= ?
     ORDER BY i.start_sunday, i.sort_order, i.id`,
    unitId,
    from,
    to,
  );
}

export async function itemById(db: Db, id: number): Promise<Item | null> {
  return (
    (await get<Item>(db, `SELECT ${ITEM_COLUMNS} FROM item i JOIN unit u ON u.id = i.unit_id WHERE i.id = ?`, id)) ??
    null
  );
}

// 刊登區間的兩端都必須是已建立的週，且結束不早於開始。有問題時回傳給使用者看的訊息。
export async function scheduleError(db: Db, startSunday: IsoDate, endSunday: IsoDate): Promise<string | null> {
  if (!(await weekRow(db, startSunday))) return '開始週不在可以排程的範圍內';
  if (!(await weekRow(db, endSunday))) return '結束週不在可以排程的範圍內';
  if (endSunday < startSunday) return '結束週不能早於開始週';
  return null;
}

const CONTENT_COLUMNS: Record<string, string> = {
  topic: 'topic',
  leader: 'leader',
  body: 'body',
  eventTime: 'event_time',
  place: 'place',
  sortOrder: 'sort_order',
};

// 規則產生的骨架不能改日期與刊登週，否則下次同步會在原本的日期再長出一筆。
const SCHEDULE_COLUMNS: Record<string, string> = {
  eventDate: 'event_date',
  startSunday: 'start_sunday',
  endSunday: 'end_sunday',
};

type ItemFields = Partial<
  Pick<Item, 'topic' | 'leader' | 'body' | 'eventTime' | 'place' | 'sortOrder' | 'eventDate' | 'startSunday' | 'endSunday'>
>;

export async function updateItem(db: Db, id: number, fields: ItemFields, actor: Actor): Promise<boolean> {
  const item = await itemById(db, id);
  if (!item) return false;

  const columns = item.ruleId === null ? { ...CONTENT_COLUMNS, ...SCHEDULE_COLUMNS } : CONTENT_COLUMNS;
  const entries = Object.entries(fields).filter(([key]) => key in columns);
  if (entries.length === 0) return true;

  const assignments = entries.map(([key]) => `${columns[key]} = ?`).join(', ');
  await run(
    db,
    `UPDATE item SET ${assignments}, updated_at = ?, updated_by = ?, updated_via = ? WHERE id = ?`,
    ...entries.map(([, value]) => (value === undefined ? null : (value as string | number | null))),
    now(),
    actor.memberId,
    actor.via,
    id,
  );
  await recordFirstFill(db, id, actor.via);
  return true;
}

// 內容從空白變成有字的那一刻，記下是誰填的。之後的修改不會改變這個紀錄。
async function recordFirstFill(db: Db, id: number, via: Via): Promise<void> {
  if (via === 'system') return;
  await run(
    db,
    `UPDATE item SET filled_via = ?
     WHERE id = ? AND filled_via IS NULL
       AND (COALESCE(topic, '') != '' OR COALESCE(leader, '') != '' OR COALESCE(body, '') != '')`,
    via,
    id,
  );
}

export async function addItem(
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
  actor: Actor,
): Promise<number> {
  const result = await run(
    db,
    `INSERT INTO item (unit_id, category, event_date, event_time, place, topic, leader, body,
                       start_sunday, end_sunday, updated_at, updated_by, updated_via)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    actor.memberId,
    actor.via,
  );
  const id = result.lastInsertRowid;
  await recordFirstFill(db, id, actor.via);
  return id;
}

// 規則產生的骨架不給刪：刪了下次同步又會長回來。聚會暫停的做法是在主題寫「本週暫停」。
// 指定 unitId 時只能刪該單位的項目。
export async function deleteItem(db: Db, id: number, unitId?: number): Promise<boolean> {
  const result =
    unitId === undefined
      ? await run(db, 'DELETE FROM item WHERE id = ? AND rule_id IS NULL', id)
      : await run(db, 'DELETE FROM item WHERE id = ? AND unit_id = ? AND rule_id IS NULL', id, unitId);
  return result.changes > 0;
}

export async function confirmWeek(db: Db, sunday: IsoDate, unitId: number, memberId: number | null): Promise<void> {
  await run(
    db,
    `INSERT INTO confirmation (sunday, unit_id, confirmed_at, confirmed_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(sunday, unit_id) DO UPDATE SET confirmed_at = excluded.confirmed_at,
                                                confirmed_by = excluded.confirmed_by`,
    sunday,
    unitId,
    now(),
    memberId,
  );
}

export interface Confirmation {
  confirmedAt: string;
  confirmedBy: string | null;
}

// 某單位某週的確認紀錄。團契的設定頁用它顯示「已確認」，不用再按一次。
export async function confirmationFor(db: Db, sunday: IsoDate, unitId: number): Promise<Confirmation | null> {
  return (
    (await get<Confirmation>(
      db,
      `SELECT c.confirmed_at AS confirmedAt, m.display_name AS confirmedBy
       FROM confirmation c LEFT JOIN member m ON m.id = c.confirmed_by
       WHERE c.sunday = ? AND c.unit_id = ?`,
      sunday,
      unitId,
    )) ?? null
  );
}

// 尚未確認的單位。週四催稿與幹事的待辦清單都用這個。
// 教會層級的內容由幹事直接維護，不在每週確認的範圍內。
export async function pendingUnits(db: Db, sunday: IsoDate): Promise<Unit[]> {
  return all<Unit>(
    db,
    `SELECT u.id, u.name, u.category FROM unit u
     WHERE u.active = 1 AND u.category != 'church'
       AND NOT EXISTS (SELECT 1 FROM confirmation c
                       WHERE c.sunday = ? AND c.unit_id = u.id)
     ORDER BY u.id`,
    sunday,
  );
}

// 上次產生週報之後由團契改過、需要幹事審的項目。幹事自己改的與系統產生的空白骨架都不必審。
// 從時間戳推導而非布林旗標，這樣不需要每週重置任何狀態。
export async function changedSince(db: Db, sunday: IsoDate): Promise<Item[]> {
  const since = (await weekRow(db, sunday))?.generated_at;
  return (await itemsForWeek(db, sunday)).filter(
    (item) => item.updatedVia === 'member' && (!since || item.updatedAt > since),
  );
}

// 回傳 false 表示沒有這一週。
export async function markGenerated(db: Db, sunday: IsoDate): Promise<boolean> {
  const result = await run(
    db,
    'UPDATE week SET generated_at = ?, locked = ? WHERE sunday = ?',
    now(),
    bool(true),
    sunday,
  );
  return result.changes > 0;
}

// 出刊快照。排版在 render.ts，它依賴這個模組，所以由呼叫端排好再傳進來。
export async function saveSnapshot(db: Db, sunday: IsoDate, html: string): Promise<void> {
  await run(
    db,
    `INSERT INTO bulletin_snapshot (sunday, html, generated_at) VALUES (?, ?, ?)
     ON CONFLICT(sunday) DO UPDATE SET html = excluded.html, generated_at = excluded.generated_at`,
    sunday,
    html,
    now(),
  );
}

export async function snapshotFor(db: Db, sunday: IsoDate): Promise<string | null> {
  const row = await get<{ html: string }>(db, 'SELECT html FROM bulletin_snapshot WHERE sunday = ?', sunday);
  return row?.html ?? null;
}

// 刪掉主日早於「台灣的今天減 N 天」的快照。只刪快照，週報資料還在，即時版照樣打得開。
// 0 代表永不刪除。
export async function pruneSnapshots(db: Db, retentionDays: number, at = new Date()): Promise<number> {
  if (retentionDays <= 0) return 0;
  const cutoff = formatDate(addDays(taipeiDate(at), -retentionDays));
  return (await run(db, 'DELETE FROM bulletin_snapshot WHERE sunday < ?', cutoff)).changes;
}

export interface Member {
  id: number;
  lineUserId: string;
  displayName: string;
  unitId: number | null;
  unitName: string | null;
  unitCategory: Unit['category'] | null;
  role: 'contributor' | 'secretary' | 'pastor';
}

const MEMBER_COLUMNS = `m.id, m.line_user_id AS lineUserId, m.display_name AS displayName,
  m.unit_id AS unitId, u.name AS unitName, u.category AS unitCategory, m.role`;

export async function addMember(
  db: Db,
  lineUserId: string,
  displayName: string,
  unitId: number | null,
  role: Member['role'],
): Promise<number> {
  // upsert 走更新路徑時 lastInsertRowid 不會變，所以用 RETURNING 取回實際那一列的 id。
  const row = (await get<{ id: number }>(
    db,
    `INSERT INTO member (line_user_id, display_name, unit_id, role) VALUES (?, ?, ?, ?)
     ON CONFLICT(line_user_id) DO UPDATE SET display_name = excluded.display_name,
                                             unit_id = excluded.unit_id,
                                             role = excluded.role,
                                             active = 1
     RETURNING id`,
    lineUserId,
    displayName,
    unitId,
    role,
  ))!;
  return row.id;
}

// 回傳 false 表示沒有這位成員。
export async function deactivateMember(db: Db, id: number): Promise<boolean> {
  return (await run(db, 'UPDATE member SET active = 0 WHERE id = ?', id)).changes > 0;
}

export async function memberByLineId(db: Db, lineUserId: string): Promise<Member | null> {
  const row = await get<Member>(
    db,
    `SELECT ${MEMBER_COLUMNS}
     FROM member m LEFT JOIN unit u ON u.id = m.unit_id
     WHERE m.line_user_id = ? AND m.active = 1`,
    lineUserId,
  );
  return row ?? null;
}

export async function listMembers(db: Db): Promise<Member[]> {
  return all<Member>(
    db,
    `SELECT ${MEMBER_COLUMNS}
     FROM member m LEFT JOIN unit u ON u.id = m.unit_id
     WHERE m.active = 1 ORDER BY m.id`,
  );
}

export interface WeekRow {
  sunday: string;
  seq: number;
  occasion: string | null;
  occasion_source: string | null;
  deadline_at: string;
  locked: number;
  generated_at: string | null;
}

export async function weekRow(db: Exec, sunday: IsoDate): Promise<WeekRow | undefined> {
  return get<WeekRow>(db, 'SELECT * FROM week WHERE sunday = ?', sunday);
}

export async function weekSeq(db: Db, sunday: IsoDate): Promise<number> {
  return (await weekRow(db, sunday))?.seq ?? isoWeek(parseDate(sunday));
}

// 截稿時間以台灣時間比較。主機可能設在任何時區，所以不依賴系統時區。

export function taipeiNow(at = new Date()): string {
  return new Date(at.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 16);
}

// 已出刊或已過截稿時間就鎖定。只擋團契端，幹事端不受限。
export async function isLocked(db: Exec, sunday: IsoDate, at = new Date()): Promise<boolean> {
  const week = await weekRow(db, sunday);
  if (!week) return false;
  return week.locked === 1 || taipeiNow(at) >= week.deadline_at;
}

const DEADLINE_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

// 重新開放某一週讓團契修改，並把截稿延到指定時間。
export async function reopenWeek(db: Db, sunday: IsoDate, deadlineAt: string): Promise<string | null> {
  if (!DEADLINE_FORMAT.test(deadlineAt)) return '截稿時間格式應為 YYYY-MM-DDTHH:MM';
  if (!(await weekRow(db, sunday))) return '找不到這一週';
  await run(db, 'UPDATE week SET deadline_at = ?, locked = ? WHERE sunday = ?', deadlineAt, bool(false), sunday);
  return null;
}

export interface FillRate {
  admin: number;
  member: number;
  rate: number | null;
}

function toFillRate(rows: { via: string; count: number }[]): FillRate {
  const admin = rows.find((row) => row.via === 'admin')?.count ?? 0;
  const member = rows.find((row) => row.via === 'member')?.count ?? 0;
  return { admin, member, rate: admin + member === 0 ? null : admin / (admin + member) };
}

// 幹事代填率：內容第一次是由幹事填入的項目所佔比例。試點用它判斷團契會不會自己填，
// 所以只看團契與事工單位；本會消息、代禱這些教會層級的內容本來就由幹事負責。
export async function fillRateForWeek(db: Db, sunday: IsoDate): Promise<FillRate> {
  const rows = await all<{ via: string; count: number }>(
    db,
    `SELECT i.filled_via AS via, COUNT(*) AS count FROM item i JOIN unit u ON u.id = i.unit_id
     WHERE ? BETWEEN i.start_sunday AND i.end_sunday AND i.filled_via IS NOT NULL
       AND u.category != 'church'
     GROUP BY i.filled_via`,
    sunday,
  );
  return toFillRate(rows);
}

// 已出刊各週的累計代填率。跨多週的項目只算一次。
export async function fillRateToDate(db: Db): Promise<FillRate> {
  const rows = await all<{ via: string; count: number }>(
    db,
    `SELECT i.filled_via AS via, COUNT(*) AS count FROM item i JOIN unit u ON u.id = i.unit_id
     WHERE i.filled_via IS NOT NULL AND u.category != 'church'
       AND EXISTS (SELECT 1 FROM week w
                   WHERE w.generated_at IS NOT NULL
                     AND w.sunday BETWEEN i.start_sunday AND i.end_sunday)
     GROUP BY i.filled_via`,
  );
  return toFillRate(rows);
}

// 不進系統的區塊，照原週報的順序留位。幹事貼圖或貼文字。週報不放講章大綱（Haw 10/22）。
export const PLACEHOLDERS: { block: string; title: string }[] = [
  { block: 'liturgy', title: '主日禮拜程序' },
  { block: 'roster', title: '聖工分擔' },
  { block: 'finance', title: '會務報告與奉獻報告' },
];

// 只接受常見圖片格式的 data URL，避免把任意內容嵌進週報。
const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

export interface Placeholder {
  block: string;
  text: string | null;
  image: string | null;
}

export async function setPlaceholder(
  db: Db,
  sunday: IsoDate,
  block: string,
  content: { text?: string | null; image?: string | null },
): Promise<string | null> {
  if (!PLACEHOLDERS.some((placeholder) => placeholder.block === block)) return '沒有這個區塊';
  if (!(await weekRow(db, sunday))) return '找不到這一週';
  const image = content.image ?? null;
  if (image !== null && !IMAGE_DATA_URL.test(image)) return '圖片格式不支援，請用 PNG、JPEG 或 WebP';
  const text = content.text?.trim() ? content.text : null;

  if (text === null && image === null) {
    await run(db, 'DELETE FROM placeholder WHERE sunday = ? AND block = ?', sunday, block);
    return null;
  }
  await run(
    db,
    `INSERT INTO placeholder (sunday, block, image_data, text) VALUES (?, ?, ?, ?)
     ON CONFLICT(sunday, block) DO UPDATE SET image_data = excluded.image_data, text = excluded.text`,
    sunday,
    block,
    image,
    text,
  );
  return null;
}

export async function placeholdersForWeek(db: Db, sunday: IsoDate): Promise<Placeholder[]> {
  return all<Placeholder>(db, 'SELECT block, text, image_data AS image FROM placeholder WHERE sunday = ?', sunday);
}

// 補上節期預設值。幹事改過的（來源為 local）不動。
export async function applyOccasions(db: Db, window: Date[]): Promise<number> {
  let applied = 0;
  for (const date of window) {
    const sunday = formatDate(date);
    const occasion = occasionFor(sunday);
    if (!occasion) continue;
    const result = await run(
      db,
      `UPDATE week SET occasion = ?, occasion_source = ?
       WHERE sunday = ? AND (occasion_source IS NULL OR occasion_source != 'local')`,
      occasion.name,
      occasion.source,
      sunday,
    );
    applied += result.changes;
  }
  return applied;
}

// 名稱空白表示取消幹事的自訂，恢復推算的節期。回傳 false 表示沒有這一週。
export async function setOccasion(db: Db, sunday: IsoDate, name: string): Promise<boolean> {
  const occasion = name.trim() ? { name: name.trim(), source: 'local' } : occasionFor(sunday);
  const result = await run(
    db,
    'UPDATE week SET occasion = ?, occasion_source = ? WHERE sunday = ?',
    occasion?.name ?? null,
    occasion?.source ?? null,
    sunday,
  );
  return result.changes > 0;
}

// 讓資料庫跟上滾動視野：補週、補節期、補骨架。三者都可以重跑，所以每次進站都呼叫。
export async function refreshWindow(db: Db, window: Date[]): Promise<void> {
  await ensureWeeks(db, window);
  await applyOccasions(db, window);
  await syncSkeletons(db, window);
}
