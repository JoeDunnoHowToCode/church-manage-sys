// 部署驗證：確認連上的資料庫（例如 Turso）真的會擋下違反外鍵的資料。
// 用法：DATABASE_URL=libsql://... DATABASE_AUTH_TOKEN=... node scripts/check-turso.ts
// 試寫一筆指向不存在單位的成員，在交易裡做，不論結果都退回，不留下任何資料。
import { config, loadEnv } from '../src/config.ts';
import { type Db, openDb, run } from '../src/db.ts';

export async function foreignKeysEnforced(db: Db): Promise<boolean> {
  const tx = await db.transaction('write');
  try {
    await run(
      tx,
      "INSERT INTO member (line_user_id, display_name, unit_id, role) VALUES ('Ucheck-foreign-key', '外鍵檢查', -1, 'contributor')",
    );
    return false;
  } catch (error) {
    // 只有外鍵錯誤才算擋下；其他錯誤（連線、表不見了）照實拋出，不能誤報有作用。
    if (String(error).includes('FOREIGN KEY constraint failed')) return true;
    throw error;
  } finally {
    await tx.rollback();
    tx.close();
  }
}

if (import.meta.filename === process.argv[1]) {
  loadEnv();
  const db = await openDb(config.databaseUrl, undefined, config.databaseAuthToken);
  const enforced = await foreignKeysEnforced(db);
  console.log(enforced ? '外鍵檢查有作用：違反外鍵的資料被擋下' : '外鍵檢查沒有作用：違反外鍵的資料寫得進去');
  process.exitCode = enforced ? 0 : 1;
}
