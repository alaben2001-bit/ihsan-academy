#!/usr/bin/env node
/*
 * cards-d1-merge-apply.mjs — تطبيق ترحيل 0013 بعد فحوص صارمة للقراءة.
 * لا ينفذ أي كتابة ما لم تتحقق كل الشروط:
 *  - زكرياء هب الريح موجود مرة واحدة فقط في أبي عبيدة، ولا نسخة له في الرحمة.
 *  - عبد اللطيف مقالة (المعتمد) موجود في فوج مسجد الرحمان الجديد.
 *  - مقالة عبد الأقدم ليس له أي مراجع سوى سجل بطاقته القانوني.
 * ثم ينفذ عبارات الترحيل واحدة تلوexec أخرى، ويتحقق من النتيجة والنسخ الاحتياطية.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const API_TOKEN = String(process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_D1_READ_TOKEN || "").trim();
const DATABASE_ID = "33123c73-73a0-4eba-9b48-d3ed5ac92266";
const API = "https://api.cloudflare.com/client/v4";

const ZAKARIA_ID = "09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d";
const ZAKARIA_USER_ID = "0bb75b55-a7b8-4280-bd18-2934ece0bd37";
const MAQALA_OLD_ID = "student-20261126-maqala-abdellatif";
const MAQALA_OLD_USER_ID = "ac91d473-96ef-4d36-9e6b-c9fc0316b775";
const MAQALA_NEW_ID = "aa2d4f83-f5a5-467e-b711-34589568c491";
const MAQALA_NEW_USER_ID = "d7588198-cd17-4905-be5b-91fe6b6dd065";
const RAHMA_GROUP_ID = "offline-872eba9b-ccca-42b1-94c3-09bf6f3a1773";
const STUDENT_IDS = [ZAKARIA_ID, MAQALA_OLD_ID, MAQALA_NEW_ID];

if (!API_TOKEN) {
  console.error("CLOUDFLARE_API_TOKEN مطلوب (صلاحية D1 Edit للتنفيذ).");
  process.exit(2);
}

async function api(path, init = {}) {
  const response = await fetch(API + path, {
    ...init,
    headers: {
      authorization: "Bearer " + API_TOKEN,
      "content-type": "application/json",
      ...(init.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const message = (body.errors || []).map((e) => e.message).filter(Boolean).join("; ") || "HTTP " + response.status;
    throw new Error("Cloudflare API: " + message);
  }
  return body;
}

async function visibleAccounts() {
  if (ACCOUNT_ID) return [{ id: ACCOUNT_ID, name: "(CLOUDFLARE_ACCOUNT_ID)" }];
  const body = await api("/accounts?per_page=50");
  return (body.result || []).map((account) => ({ id: account.id, name: account.name }));
}

async function d1Databases(account) {
  const body = await api(`/accounts/${account}/d1/database?per_page=100`);
  return (body.result || []).map((item) => ({ id: item.id || item.uuid || item.database_id || "", name: item.name }));
}

async function query(account, sql) {
  const body = await api(`/accounts/${account}/d1/database/${DATABASE_ID}/query`, {
    method: "POST",
    body: JSON.stringify({ sql })
  });
  const first = Array.isArray(body.result) ? body.result[0] : body.result;
  if (first && first.success === false) throw new Error("D1: " + (first.error || "query failed"));
  return first?.results || [];
}

const sqlList = (values) => values.map((value) => "'" + String(value).replace(/'/g, "''") + "'").join(",");

const STUDENTS_SQL = `SELECT s.id, s.display_name, s.active, s.user_id,
       g.id AS group_id, g.name AS group_name, COALESCE(sc.name,'') AS school_name,
       COALESCE(t.display_name,'') AS teacher_name
  FROM students s
  LEFT JOIN groups g ON g.id=s.group_id
  LEFT JOIN quran_schools sc ON sc.id=g.school_id
  LEFT JOIN users t ON t.id=g.teacher_id
 WHERE s.id IN (${sqlList(STUDENT_IDS)})
 ORDER BY s.display_name, s.created_at`;

const SUMMARY_SQL = `SELECT
  (SELECT COUNT(*) FROM students WHERE active=1) AS active_students,
  (SELECT COUNT(*) FROM academy_records WHERE collection='student_cards') AS card_records,
  (SELECT COUNT(*) FROM students s WHERE s.active=1 AND NOT EXISTS (
     SELECT 1 FROM academy_records r WHERE r.collection='student_cards' AND (r.id=s.id OR r.student_id=s.id)
   )) AS students_without_card,
  (SELECT COUNT(*) FROM students s WHERE s.active=1 AND (
      SELECT COUNT(*) FROM academy_records r WHERE r.collection='student_cards' AND (r.id=s.id OR r.student_id=s.id)
    ) > 1) AS students_with_duplicate_records,
  (SELECT COUNT(*) FROM academy_records r WHERE r.collection='student_cards'
     AND (json_extract(r.payload_json,'$.id') IS NOT r.student_id
       OR json_extract(r.payload_json,'$.student_id') IS NOT r.student_id)) AS records_with_identity_mismatch`;

const REFERENCE_DEFS = [
  ["point_events", "student_id"],
  ["store_redemptions", "student_id"],
  ["student_point_streaks", "student_id"],
  ["student_activity_streaks", "student_id"],
  ["student_activity_badges", "student_id"],
  ["student_streak_badges", "student_id"],
  ["student_ethics", "student_id"],
  ["student_referrals", "inviter_student_id"],
  ["student_referrals", "invited_student_id"],
  ["quran_paths", "student_id"],
  ["quran_daily", "student_id"],
  ["quran_pairs", "student_a"],
  ["quran_pairs", "student_b"],
  ["quran_pair_sessions", "reciter_id"],
  ["quran_pair_sessions", "listener_id"],
  ["quran_stations", "student_id"],
  ["quran_makeups", "student_id"],
  ["competition_registrations", "student_id"],
  ["competition_results", "student_id"],
  ["student_store_opening_balances", "student_id"]
];

function fail(message) {
  throw new Error("PREFLIGHT: " + message);
}

async function preflight(account) {
  const students = await query(account, STUDENTS_SQL);
  const byId = Object.fromEntries(students.map((s) => [s.id, s]));
  if (students.length !== 3) fail("expected 3 student rows, found " + students.length);
  const zakaria = byId[ZAKARIA_ID];
  const oldMaqala = byId[MAQALA_OLD_ID];
  const newMaqala = byId[MAQALA_NEW_ID];
  if (!zakaria || zakaria.display_name !== "زكرياء هب الريح" || zakaria.group_name !== "أبي عبيدة" || Number(zakaria.active) !== 1 || zakaria.user_id !== ZAKARIA_USER_ID) {
    fail("Zakaria Abu Ubaida row is not in the inventoried state");
  }
  if (!oldMaqala || oldMaqala.display_name !== "مقالة عبد اللطيف" || oldMaqala.group_id !== RAHMA_GROUP_ID || Number(oldMaqala.active) !== 1 || oldMaqala.user_id !== MAQALA_OLD_USER_ID) {
    fail("older Maqala Al-Rahma row is not in the inventoried state");
  }
  if (!newMaqala || newMaqala.display_name !== "عبد اللطيف مقالة" || newMaqala.group_name !== "مسجد الرحمان" || newMaqala.teacher_name !== "الشيخ شعيب" || Number(newMaqala.active) !== 1 || newMaqala.user_id !== MAQALA_NEW_USER_ID) {
    fail("approved new Maqala row is not in the inventoried state");
  }

  const exactZakaria = await query(account, `SELECT COUNT(*) AS n FROM students WHERE display_name='زكرياء هب الريح'`);
  if (Number(exactZakaria[0]?.n) !== 1) fail("more than one active-duty Zakaria Hub al-Rih row exists");
  const zakariaInRahma = await query(account, `SELECT COUNT(*) AS n FROM students WHERE group_id='${RAHMA_GROUP_ID}' AND display_name='زكرياء هب الريح'`);
  if (Number(zakariaInRahma[0]?.n) !== 0) fail("Zakaria Hub al-Rih unexpectedly exists in Al-Rahma; aborting for manual review");

  for (const id of STUDENT_IDS) {
    const cards = await query(account, `SELECT COUNT(*) AS n FROM academy_records WHERE collection='student_cards' AND (id='${id}' OR student_id='${id}')`);
    if (Number(cards[0]?.n) !== 1) fail("student " + id + " does not have exactly one card record");
  }
  const oldAcademy = await query(account, `SELECT collection, COUNT(*) AS n FROM academy_records WHERE student_id='${MAQALA_OLD_ID}' GROUP BY collection`);
  if (oldAcademy.length !== 1 || oldAcademy[0].collection !== "student_cards" || Number(oldAcademy[0].n) !== 1) {
    fail("older Maqala has academy_records beyond its single student card");
  }
  const oldOwner = await query(account, `SELECT COUNT(*) AS n FROM academy_records WHERE owner_user_id='${MAQALA_OLD_USER_ID}'`);
  if (Number(oldOwner[0]?.n) !== 0) fail("older Maqala user owns academy_records");

  for (const [table, column] of REFERENCE_DEFS) {
    let rows;
    try {
      rows = await query(account, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column}='${MAQALA_OLD_ID}'`);
    } catch (error) {
      fail("cannot verify references in " + table + "." + column + ": " + error.message);
    }
    if (Number(rows[0]?.n) !== 0) fail("older Maqala now has references in " + table + "." + column);
  }
  for (const table of ["sessions", "audit_log", "google_identities", "join_requests"]) {
    let rows;
    try {
      rows = await query(account, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id='${MAQALA_OLD_USER_ID}'`);
    } catch (error) {
      fail("cannot verify user references in " + table + ": " + error.message);
    }
    if (Number(rows[0]?.n) !== 0) fail("older Maqala user now has references in " + table);
  }
  return students;
}

function migrationStatements() {
  const path = fileURLToPath(new URL("../migrations/0013_dedup_maqala_student.sql", import.meta.url));
  const raw = readFileSync(path, "utf8");
  const statements = raw
    .split(/;\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.split("\n").some((line) => line.trim() && !line.trim().startsWith("--")));
  if (statements.length !== 12) throw new Error("expected 12 migration statements, parsed " + statements.length);
  return statements;
}

async function verify(account) {
  const students = await query(account, STUDENTS_SQL);
  const ids = new Set(students.map((s) => s.id));
  const users = await query(account, `SELECT id, display_name FROM users WHERE id IN ('${ZAKARIA_USER_ID}','${MAQALA_OLD_USER_ID}','${MAQALA_NEW_USER_ID}') ORDER BY id`);
  const cards = await query(account, `SELECT id, student_id FROM academy_records WHERE collection='student_cards' AND (id IN (${sqlList(STUDENT_IDS)}) OR student_id IN (${sqlList(STUDENT_IDS)})) ORDER BY id`);
  const backups = await query(account, `SELECT
    (SELECT COUNT(*) FROM _backup_0013_students) AS students,
    (SELECT COUNT(*) FROM _backup_0013_users) AS users,
    (SELECT COUNT(*) FROM _backup_0013_academy_records) AS academy_records`);
  const summary = (await query(account, SUMMARY_SQL))[0] || {};
  const checks = {
    zakaria_abu_ubaida_kept: ids.has(ZAKARIA_ID),
    approved_maqala_kept: ids.has(MAQALA_NEW_ID),
    older_maqala_student_removed: !ids.has(MAQALA_OLD_ID),
    older_maqala_user_removed: !users.some((u) => u.id === MAQALA_OLD_USER_ID),
    older_maqala_card_removed: !cards.some((c) => c.id === MAQALA_OLD_ID || c.student_id === MAQALA_OLD_ID),
    approved_cards_kept: cards.some((c) => c.id === ZAKARIA_ID) && cards.some((c) => c.id === MAQALA_NEW_ID),
    backups_present: Number(backups[0]?.students) >= 3 && Number(backups[0]?.users) >= 3 && Number(backups[0]?.academy_records) >= 3
  };
  if (Object.values(checks).some((value) => !value)) {
    throw new Error("verification failed: " + JSON.stringify({ checks, students, users, cards, backups, summary }));
  }
  return { checks, students, users, cards, backups: backups[0], summary };
}

async function main() {
  const accounts = await visibleAccounts();
  if (!accounts.length) throw new Error("لا يرى التوكن أي حساب.");
  let lastError = null;
  for (const account of accounts) {
    try {
      const databases = await d1Databases(account.id);
      if (!databases.some((item) => item.id === DATABASE_ID)) {
        lastError = new Error("قاعدة الهدف غير ظاهرة لهذا الحساب.");
        continue;
      }
      const before = await preflight(account.id);
      const statements = migrationStatements();
      for (const statement of statements) await query(account.id, statement);
      const verification = await verify(account.id);
      console.log(JSON.stringify({
        applied: true,
        database_id: DATABASE_ID,
        account_checked: account.id,
        preflight_students: before.map((s) => ({ id: s.id, display_name: s.display_name, group_name: s.group_name })),
        statements_executed: statements.length,
        verification
      }, null, 2));
      return;
    } catch (error) {
      lastError = error;
      if (String(error.message || "").startsWith("PREFLIGHT:")) break;
    }
  }
  throw lastError || new Error("تعذر التطبيق.");
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exitCode = 1;
});
