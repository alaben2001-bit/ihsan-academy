#!/usr/bin/env node
/*
 * cards-bulk-local-test.mjs
 * اختبار محلي سلوكي لمسار بطاقات الفوج على العامل الحقيقي (src/index.js)
 * مع قاعدة SQLite داخل الذاكرة. يثبت أن:
 *  - سجلات البطاقة المكررة تُقرأ حتميًا (السجل القانوني أولًا) دون حذف أو دمج.
 *  - سجل قديم غير قانوني يُعرض كما هو دون كتابة سجل جديد أو إصدار QR جديد.
 *  - فشل طالب واحد لا يُسقط بقية الفوج.
 *  - ترقيم الصفحات (offset/limit) لا يفقد بطاقة ولا يكررها.
 */
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log("PASS " + name);
  } else {
    failures.push(name + (detail ? ": " + detail : ""));
    console.log("FAIL " + name + (detail ? ": " + detail : ""));
  }
}

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (value) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
const nowIso = () => new Date().toISOString();

class MockDB {
  constructor(db) {
    this.db = db;
  }
  prepare(sql) {
    const db = this.db;
    const bound = (args) => ({
      first: async () => {
        const row = db.prepare(sql).get(...args);
        return row === undefined ? null : row;
      },
      all: async () => ({ results: db.prepare(sql).all(...args), success: true }),
      run: async () => ({ success: true, meta: db.prepare(sql).run(...args) })
    });
    return {
      ...bound([]),
      bind: (...args) => bound(args)
    };
  }
}

async function main() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, identity_normalized TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL DEFAULT '', role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, must_change_password INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL);
    CREATE TABLE quran_schools (id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, school_id TEXT, teacher_id TEXT, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE students (id TEXT PRIMARY KEY, user_id TEXT, display_name TEXT NOT NULL, group_id TEXT, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE academy_records (collection TEXT NOT NULL, id TEXT NOT NULL, owner_user_id TEXT, group_id TEXT, student_id TEXT, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (collection, id));
    CREATE TABLE audit_log (id TEXT PRIMARY KEY, user_id TEXT, action TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE point_events (event_key TEXT, kind TEXT, points INTEGER, student_id TEXT, reversed_at TEXT, event_type TEXT);
  `);
  const insert = (sql, ...args) => db.prepare(sql).run(...args);
  insert("INSERT INTO users (id,display_name,identity_normalized,role,active) VALUES (?,?,?,?,1)", "admin-1", "مدير اختبار", "admin@local", "admin");
  const sessionToken = "a".repeat(64);
  const csrfToken = "b".repeat(64);
  insert("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)", await sha256(sessionToken), "admin-1", new Date(Date.now() + 3600_000).toISOString());
  insert("INSERT INTO quran_schools (id,name) VALUES (?,?)", "school-1", "مدرسة اختبار محلية");
  insert("INSERT INTO groups (id,name,school_id,active) VALUES (?,?,?,1)", "group-1", "فوج اختبار محلي", "school-1");
  for (const [id, name] of [["s1", "طالب أ"], ["s2", "طالب ب"], ["s3", "طالب ج"], ["s4", "طالب د"]])
    insert("INSERT INTO students (id,display_name,group_id,active) VALUES (?,?,?,1)", id, name, "group-1");

  const card = (id, extra = {}) => JSON.stringify({ id, student_id: id, group_id: "group-1", name: "بطاقة " + id, tokens: {}, ...extra });
  // s1: سجل قانوني قديم + سجل مكرر أحدث → يجب اختيار القانوني وعدم المساس بأي منهما.
  insert("INSERT INTO academy_records (collection,id,student_id,payload_json,updated_at) VALUES ('student_cards','s1','s1',?,?)", card("s1"), "2026-01-01T00:00:00.000Z");
  insert("INSERT INTO academy_records (collection,id,student_id,payload_json,updated_at) VALUES ('student_cards','old-s1','s1',?,?)", card("s1", { name: "نسخة قديمة" }), "2026-06-01T00:00:00.000Z");
  // s2: سجل وحيد غير قانوني (معرّفه لا يساوي معرّف الطالب).
  insert("INSERT INTO academy_records (collection,id,student_id,payload_json,updated_at) VALUES ('student_cards','legacy-s2','s2',?,?)", card("s2"), "2025-01-01T00:00:00.000Z");
  // s3: بلا بطاقة → الإنشاء التلقائي الطبيعي مسموح.
  // s4: سجلات لا تحمل هوية الطالب → خطأ معزول.
  insert("INSERT INTO academy_records (collection,id,student_id,payload_json,updated_at) VALUES ('student_cards','x4','s4',?,?)", JSON.stringify({ id: "someone-else", student_id: "someone-else", tokens: {} }), "2026-01-01T00:00:00.000Z");

  const env = { DB: new MockDB(db), APP_ENV: "test" };
  const before = {
    s1: db.prepare("SELECT id,payload_json FROM academy_records WHERE collection='student_cards' AND student_id='s1' ORDER BY id").all(),
    s2: db.prepare("SELECT id,payload_json FROM academy_records WHERE collection='student_cards' AND student_id='s2' ORDER BY id").all()
  };

  const cards = [];
  let offset = 0;
  let pages = 0;
  let failedTotal = 0;
  while (true) {
    const request = new Request("https://a-ihsan.pages.dev/api/student-cards/bulk", {
      method: "POST",
      headers: { cookie: "__Host-ihsan_session=" + sessionToken + "; __Host-ihsan_csrf=" + csrfToken, "x-csrf-token": csrfToken, "content-type": "application/json" },
      body: JSON.stringify({ group_id: "group-1", offset, limit: 2 })
    });
    const response = await worker.fetch(request, env);
    const data = await response.json();
    check("page " + (pages + 1) + " responds 200", response.status === 200, JSON.stringify(data).slice(0, 200));
    pages++;
    cards.push(...(data.cards || []));
    failedTotal += Number(data.failed) || 0;
    if (!data.has_more) break;
    offset = data.next_offset;
    if (pages > 10) throw new Error("pagination did not finish");
  }

  const byId = Object.fromEntries(cards.map((row) => [row.student.id, row]));
  check("all four students returned exactly once", cards.length === 4 && new Set(cards.map((row) => row.student.id)).size === 4, cards.map((row) => row.student.id).join(","));
  check("pagination returned two pages of two", pages === 1 + Math.ceil(3 / 2), String(pages));
  check("the duplicate-record student is still shown", byId.s1?.card?.id === "s1", JSON.stringify(byId.s1 || null));
  check("the duplicate-record student is flagged for review", byId.s1?.needs_repair === true && /مكررة/.test(byId.s1?.warning || ""), JSON.stringify(byId.s1 || null));
  check("the legacy-record student is still shown", byId.s2?.card?.id === "s2", JSON.stringify(byId.s2 || null));
  check("the legacy-record student is flagged for repair", byId.s2?.needs_repair === true && /قديمة/.test(byId.s2?.warning || ""), JSON.stringify(byId.s2 || null));
  check("the student without a card gets the normal canonical card", byId.s3?.card?.id === "s3" && byId.s3?.needs_repair !== true, JSON.stringify(byId.s3 || null));
  check("one failing student does not abort the group", failedTotal === 1 && byId.s4?.card === null && Boolean(byId.s4?.error), JSON.stringify(byId.s4 || null));

  const afterS1 = db.prepare("SELECT id,payload_json FROM academy_records WHERE collection='student_cards' AND student_id='s1' ORDER BY id").all();
  const afterS2 = db.prepare("SELECT id,payload_json FROM academy_records WHERE collection='student_cards' AND student_id='s2' ORDER BY id").all();
  check("duplicate records are neither deleted nor merged", JSON.stringify(afterS1) === JSON.stringify(before.s1) && afterS1.length === 2);
  check("no new QR token is issued on duplicate records", !JSON.parse(afterS1.find((row) => row.id === "s1").payload_json).tokens?.profile && !JSON.parse(afterS1.find((row) => row.id === "s1").payload_json).tokens?.add_points);
  check("the non-canonical record is not overwritten and no canonical copy is created", JSON.stringify(afterS2) === JSON.stringify(before.s2) && afterS2.length === 1);
  check("the conflict error creates no card record", db.prepare("SELECT COUNT(*) AS n FROM academy_records WHERE collection='student_cards' AND student_id='s4'").get().n === 1);
  check("every page is audited", db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='student_cards_bulk'").get().n === pages);

  db.close();
  console.log("\n" + passed + " checks passed, " + failures.length + " failed.");
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error("FAILED:", error?.stack || error);
  process.exitCode = 1;
});
