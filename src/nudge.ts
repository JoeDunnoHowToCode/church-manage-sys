// 週四催稿。只推給還沒確認的單位，取代幹事一個一個私訊追人。
// 正式環境由 Vercel 排程呼叫 /api/cron/nudge；本機可手動執行：node src/nudge.ts
import { config, loadEnv } from './config.ts';
import { openDb, type Db } from './db.ts';
import { pushText } from './line.ts';
import { listMembers, pendingUnits, refreshWindow, type Member } from './repo.ts';
import { currentSunday, formatDate, rollingWindow, type IsoDate } from './week.ts';

export async function nudgeTargets(db: Db, sunday: IsoDate): Promise<Member[]> {
  const pending = new Set((await pendingUnits(db, sunday)).map((unit) => unit.id));
  return (await listMembers(db)).filter(
    (member) => member.unitId !== null && pending.has(member.unitId),
  );
}

export function nudgeText(member: Member, sunday: IsoDate, liffUrl: string): string {
  return [
    `${member.unitName}的週報內容確認`,
    ``,
    `${sunday} 這一週的週報明天截稿。`,
    `請點開看一眼，沒有要改就按「沒有異動」。`,
    ``,
    liffUrl,
  ].join('\n');
}

export async function runNudge(
  db: Db,
  sunday: IsoDate,
  push = pushText,
): Promise<{ sent: number; failed: number }> {
  const liffUrl = `https://liff.line.me/${config.liffId}`;
  let sent = 0;
  let failed = 0;

  for (const member of await nudgeTargets(db, sunday)) {
    try {
      await push(member.lineUserId, nudgeText(member, sunday, liffUrl));
      sent += 1;
    } catch (error) {
      // 一個人推不出去不該中斷其他人的通知。
      failed += 1;
      console.error(`推播給 ${member.displayName} 失敗：`, error);
    }
  }
  return { sent, failed };
}

if (import.meta.filename === process.argv[1]) {
  loadEnv();
  const db = await openDb(config.databaseUrl, undefined, config.databaseAuthToken);
  await refreshWindow(db, rollingWindow(new Date()));
  const sunday = process.argv[2] ?? formatDate(currentSunday(new Date()));
  const result = await runNudge(db, sunday);
  console.log(`${sunday} 催稿：送出 ${result.sent} 則，失敗 ${result.failed} 則`);
}
