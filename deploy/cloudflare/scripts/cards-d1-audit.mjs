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

const NAMED_SQL = `SELECT s.id, s.display_name, COALESCE(g.name,'') AS group_name, s.active
  FROM students s LEFT JOIN groups g ON g.id=s.group_id
  WHERE s.display_name LIKE '%هب الريح%'
     OR s.display_name LIKE '%عبد اللطيف%'
     OR s.display_name LIKE '%أنس محنان%'
  ORDER BY s.display_name LIMIT 20`;

async function main() {
  const accounts = await visibleAccounts();
  if (!accounts.length) throw new Error("لا يرى التوكن أي حساب؛ تحقق من صلاحياته أو مرّر CLOUDFLARE_ACCOUNT_ID.");
  let used = null, summary = null, named = null, lastError = null;
  for (const account of accounts) {
    try {
      summary = (await query(account.id, SUMMARY_SQL))[0] || {};
      named = await query(account.id, NAMED_SQL);
      used = account.id;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!used) {
    const seen = accounts.map((account) => account.name + " (" + account.id + ")").join(", ") || "لا شيء";
    throw new Error((lastError?.message || "تعذر الاستعلام.") + " | الحسابات التي يراها التوكن: " + seen);
  }
  console.log(JSON.stringify({
    read_only: true,
    database_id: DATABASE_ID,
    account_checked: used,
    summary,
    named_students: named
  }, null, 2));
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exitCode = 1;
});
