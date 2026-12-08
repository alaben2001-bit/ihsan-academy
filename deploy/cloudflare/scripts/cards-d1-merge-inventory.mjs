#!/usr/bin/env node
/*
 * cards-d1-merge-inventory.mjs — جرد قراءة فقط قبل أي حذف/دمج.
 * يطبع أعداد المراجع فقط، ولا يطبع payload_json أو رموز QR أو بيانات دخول.
 */
const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const API_TOKEN = String(process.env.CLOUDFLARE_D1_READ_TOKEN || process.env.CLOUDFLARE_API_TOKEN || "").trim();
const DATABASE_ID = "33123c73-73a0-4eba-9b48-d3ed5ac92266";
const API = "https://api.cloudflare.com/client/v4";

const ZAKARIA_ID = "09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d";
const MAQALA_OLD_ID = "student-20261126-maqala-abdellatif";
const MAQALA_NEW_ID = "aa2d4f83-f5a5-467e-b711-34589568c491";
const STUDENT_IDS = [ZAKARIA_ID, MAQALA_OLD_ID, MAQALA_NEW_ID];

if (!API_TOKEN) {
  console.error("CLOUDFLARE_D1_READ_TOKEN مطلوب (صلاحية D1 Read فقط).");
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

const STUDENT_SQL = `SELECT s.id, s.display_name, s.active, s.created_at, s.user_id,
       u.display_name AS user_name, u.role AS user_role, u.active AS user_active,
       g.id AS group_id, g.name AS group_name, g.created_at AS group_created_at,
       COALESCE(sc.name,'') AS school_name, COALESCE(t.display_name,'') AS teacher_name
  FROM students s
  LEFT JOIN users u ON u.id=s.user_id
  LEFT JOIN groups g ON g.id=s.group_id
  LEFT JOIN quran_schools sc ON sc.id=g.school_id
  LEFT JOIN users t ON t.id=g.teacher_id
 WHERE s.id IN (${sqlList(STUDENT_IDS)})
 ORDER BY s.display_name, s.created_at`;

const ZAKARIA_VARIANTS_SQL = `SELECT s.id, s.display_name, s.active, s.created_at,
       g.id AS group_id, g.name AS group_name, COALESCE(sc.name,'') AS school_name
  FROM students s
  LEFT JOIN groups g ON g.id=s.group_id
  LEFT JOIN quran_schools sc ON sc.id=g.school_id
 WHERE s.display_name LIKE '%زكرياء%'
    OR s.display_name LIKE '%هب الريح%'
    OR s.display_name LIKE '%زاكي%'
    OR s.display_name LIKE '%هب الريح%'
 ORDER BY s.display_name, s.created_at LIMIT 50`;

const RAHMA_GROUP_STUDENTS_SQL = `SELECT s.id, s.display_name, s.active, s.created_at
  FROM students s
  JOIN groups g ON g.id=s.group_id
 WHERE g.name='الرحمة'
   AND (s.display_name LIKE '%زكرياء%' OR s.display_name LIKE '%هب%' OR s.display_name LIKE '%زاكي%' OR s.display_name LIKE '%ريح%')
 ORDER BY s.display_name LIMIT 50`;

const CARD_RECORDS_SQL = `SELECT id, student_id,
       json_extract(payload_json,'$.name') AS payload_name,
       updated_at
  FROM academy_records
 WHERE collection='student_cards'
   AND (id IN (${sqlList(STUDENT_IDS)}) OR student_id IN (${sqlList(STUDENT_IDS)}))
 ORDER BY student_id, updated_at, id`;

const ACADEMY_BY_STUDENT_SQL = `SELECT collection, sid, COUNT(*) AS records
  FROM (
    SELECT collection,
      COALESCE(student_id,
        CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.student_id') END,
        CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.studentId') END) AS sid
      FROM academy_records
  )
 WHERE sid IN (${sqlList(STUDENT_IDS)})
 GROUP BY collection, sid
 ORDER BY collection, sid`;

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

async function referenceCounts(account) {
  const out = [];
  for (const [table, column] of REFERENCE_DEFS) {
    try {
      const rows = await query(account, `SELECT ${column} AS ref_id, COUNT(*) AS n FROM ${table} WHERE ${column} IN (${sqlList(STUDENT_IDS)}) GROUP BY ${column} ORDER BY ${column}`);
      for (const row of rows) out.push({ table, column, student_id: row.ref_id, count: row.n });
    } catch (error) {
      out.push({ table, column, error: error.message });
    }
  }
  return out;
}

async function userReferenceCounts(account, students) {
  const userIds = [...new Set(students.map((s) => s.user_id).filter(Boolean).filter((id) => /^[A-Za-z0-9_-]+$/.test(id)))];
  if (!userIds.length) return { user_ids: [], references: [], academy_owner_records: [] };
  const defs = [
    ["sessions", "user_id"],
    ["audit_log", "user_id"],
    ["google_identities", "user_id"],
    ["join_requests", "user_id"]
  ];
  const references = [];
  for (const [table, column] of defs) {
    try {
      const rows = await query(account, `SELECT ${column} AS ref_id, COUNT(*) AS n FROM ${table} WHERE ${column} IN (${sqlList(userIds)}) GROUP BY ${column} ORDER BY ${column}`);
      for (const row of rows) references.push({ table, column, user_id: row.ref_id, count: row.n });
    } catch (error) {
      references.push({ table, column, error: error.message });
    }
  }
  let academyOwnerRecords = [];
  try {
    academyOwnerRecords = await query(account, `SELECT collection, owner_user_id, COUNT(*) AS records FROM academy_records WHERE owner_user_id IN (${sqlList(userIds)}) GROUP BY collection, owner_user_id ORDER BY collection, owner_user_id`);
  } catch (error) {
    academyOwnerRecords = [{ error: error.message }];
  }
  return { user_ids: userIds, references, academy_owner_records: academyOwnerRecords };
}

async function main() {
  const accounts = await visibleAccounts();
  if (!accounts.length) throw new Error("لا يرى التوكن أي حساب.");
  let used = null;
  let lastError = null;
  for (const account of accounts) {
    try {
      const databases = await d1Databases(account.id);
      if (!databases.some((item) => item.id === DATABASE_ID)) {
        lastError = new Error("قاعدة الهدف غير ظاهرة لهذا الحساب: " + databases.map((d) => d.name + " (" + d.id + ")").join(", "));
        continue;
      }
      const students = await query(account.id, STUDENT_SQL);
      const result = {
        read_only: true,
        database_id: DATABASE_ID,
        account_checked: account.id,
        students,
        zakaria_variants: await query(account.id, ZAKARIA_VARIANTS_SQL),
        zakaria_in_rahma_group: await query(account.id, RAHMA_GROUP_STUDENTS_SQL),
        card_records: await query(account.id, CARD_RECORDS_SQL),
        academy_records_by_student: await query(account.id, ACADEMY_BY_STUDENT_SQL),
        student_references: await referenceCounts(account.id),
        user_references: await userReferenceCounts(account.id, students)
      };
      console.log(JSON.stringify(result, null, 2));
      used = account.id;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!used) throw lastError || new Error("تعذر الجرد من الحسابات المتاحة للتوكن.");
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exitCode = 1;
});
