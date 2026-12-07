#!/usr/bin/env node
/*
 * cards-d1-audit.mjs — تدقيق قراءة فقط لقاعدة D1 الإنتاجية.
 * لا ينفّذ إلا SELECT، ولا يطبع إلا إحصاءات مجملة والصفوف الثلاثة المطلوبة.
 *
 * التشغيل:
 *   CLOUDFLARE_API_TOKEN=... node scripts/cards-d1-audit.mjs
 *   CLOUDFLARE_ACCOUNT_ID=... (اختياري إذا كان التوكن يرى حسابًا واحدًا)
 */
const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const API_TOKEN = String(process.env.CLOUDFLARE_D1_READ_TOKEN || process.env.CLOUDFLARE_API_TOKEN || "").trim();
const DATABASE_ID = "33123c73-73a0-4eba-9b48-d3ed5ac92266";
const API = "https://api.cloudflare.com/client/v4";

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
  try {
    const body = await api(`/accounts/${account}/d1/database?per_page=100`);
    return { databases: (body.result || []).map((item) => ({ id: item.id || item.uuid || item.database_id || "", name: item.name })) };
  } catch (error) {
    return { error: error.message, databases: [] };
  }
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

const NAMED_SQL = `SELECT s.id, s.display_name, s.active, s.created_at,
       COALESCE(g.name,'') AS group_name,
       COALESCE(sc.name,'') AS school_name,
       (SELECT COUNT(*) FROM academy_records r
         WHERE r.collection='student_cards'
           AND (r.id=s.id OR r.student_id=s.id)) AS card_records,
       (SELECT MAX(r.id) FROM academy_records r
         WHERE r.collection='student_cards' AND r.student_id=s.id AND r.id=s.id) AS canonical_card_id,
       (SELECT MAX(r.id) FROM academy_records r
         WHERE r.collection='student_cards' AND r.student_id=s.id AND r.id<>s.id) AS extra_card_id
  FROM students s
  LEFT JOIN groups g ON g.id=s.group_id
  LEFT JOIN quran_schools sc ON sc.id=g.school_id
  WHERE s.display_name LIKE '%هب الريح%'
     OR s.display_name LIKE '%عبد اللطيف%'
     OR s.display_name LIKE '%محنان%'
  ORDER BY s.display_name LIMIT 20`;

const GROUPS_SQL = `SELECT g.id, g.created_at, g.name AS group_name, g.active,
       COALESCE(sc.name,'') AS school_name,
       COALESCE(u.display_name,'') AS teacher_name,
       SUM(CASE WHEN s.active=1 THEN 1 ELSE 0 END) AS active_students,
       COUNT(s.id) AS total_students
  FROM groups g
  LEFT JOIN quran_schools sc ON sc.id=g.school_id
  LEFT JOIN users u ON u.id=g.teacher_id
  LEFT JOIN students s ON s.group_id=g.id
 WHERE g.active=1
   AND (sc.name LIKE '%الرحمان%'
     OR sc.name LIKE '%الرحمة%'
     OR g.name LIKE '%الرحمان%'
     OR g.name LIKE '%الرحمة%'
     OR u.display_name LIKE '%شعيب%')
 GROUP BY g.id, g.created_at, g.name, g.active, sc.name, u.display_name
 ORDER BY sc.name, g.created_at, g.name`;

async function main() {
  const accounts = await visibleAccounts();
  if (!accounts.length) throw new Error("لا يرى التوكن أي حساب؛ تحقق من صلاحياته أو مرّر CLOUDFLARE_ACCOUNT_ID.");
  let used = null, summary = null, named = null, groups = null, lastError = null;
  const diagnostics = [];
  for (const account of accounts) {
    const listing = await d1Databases(account.id);
    const targetVisible = listing.databases.some((item) => item.id === DATABASE_ID);
    diagnostics.push({
      account_id: account.id,
      account_name: account.name,
      target_database_visible: targetVisible,
      database_listing_error: listing.error || null,
      databases: listing.databases
    });
    if (!targetVisible) {
      lastError = new Error("قاعدة الهدف " + DATABASE_ID + " غير ظاهرة ضمن قواعد D1 لهذا الحساب.");
      continue;
    }
    try {
      summary = (await query(account.id, SUMMARY_SQL))[0] || {};
      named = await query(account.id, NAMED_SQL);
      groups = await query(account.id, GROUPS_SQL);
      used = account.id;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!used) {
    const detail = diagnostics.map((item) =>
      item.account_name + " (" + item.account_id + ") target=" + item.target_database_visible +
      " databases=[" + item.databases.map((db) => db.name + " (" + db.id + ")").join(", ") + "]" +
      (item.database_listing_error ? " error=" + item.database_listing_error : "")
    ).join(" | ");
    throw new Error((lastError?.message || "تعذر الاستعلام.") + " | " + detail);
  }
  console.log(JSON.stringify({
    read_only: true,
    database_id: DATABASE_ID,
    database_visible: true,
    account_checked: used,
    summary,
    named_students: named,
    relevant_groups: groups
  }, null, 2));
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exitCode = 1;
});
