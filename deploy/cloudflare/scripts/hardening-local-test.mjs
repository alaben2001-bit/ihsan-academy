// In-process hardening checks against the real worker (src/index.js) with an
// in-memory SQLite D1 stand-in and the real migration files. No wrangler dev
// or network is needed:  node scripts/hardening-local-test.mjs
// Covers: bootstrap-once, per-account random temporary passwords, forced
// change, central point audit, unified points ranking, student isolation,
// and the per-IP login throttle.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../src/index.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) { passed++; console.log("PASS " + name); }
  else { failed++; console.log("FAIL " + name + (detail ? " :: " + String(detail).slice(0, 300) : "")); }
};

class MockDB {
  constructor(db) { this.db = db; }
  prepare(sql) {
    const db = this.db;
    const bound = (args) => ({
      first: async () => { const r = db.prepare(sql).get(...args); return r === undefined ? null : r; },
      all: async () => ({ results: db.prepare(sql).all(...args), success: true }),
      run: async () => ({ success: true, meta: db.prepare(sql).run(...args) })
    });
    return { ...bound([]), bind: (...a) => bound(a) };
  }
  async batch(stmts) {
    const out = [];
    for (const s of stmts) out.push(await s.run());
    return out;
  }
}

const db = new DatabaseSync(":memory:");
const migDir = new URL("../migrations", import.meta.url).pathname;
for (const f of readdirSync(migDir).filter(x => x.endsWith(".sql")).sort()) {
  try { db.exec(readFileSync(migDir + "/" + f, "utf8")); console.log("migration ok", f); }
  catch (e) { console.log("migration FAILED", f, String(e?.message || e).slice(0, 200)); }
}

const env = {
  DB: new MockDB(db),
  APP_ENV: "test",
  BOOTSTRAP_SECRET: "smoke-bootstrap-secret-1234",
  ASSETS: { fetch: async () => new Response("nf", { status: 404 }) }
};

async function call(path, { method = "GET", token = "", body, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["content-type"] = "application/json";
  if (token) h.authorization = "Bearer " + token;
  const req = new Request("https://test.local" + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await worker.fetch(req, env);
  const data = await res.json().catch(() => null);
  const setCookie = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""];
  let tok = "";
  for (const c of setCookie) { const m = /__Host-ihsan_session=([a-f0-9]{64})/i.exec(c || ""); if (m) tok = m[1]; }
  return { status: res.status, data, token: tok };
}

// 1) Bootstrap admin
const boot = await call("/api/admin/bootstrap", { method: "POST", headers: { "x-bootstrap-secret": "smoke-bootstrap-secret-1234" }, body: { name: "مدير الدخان", email: "admin@smoke.local", password: "SmokeAdmin#2026Strong" } });
check("bootstrap creates first admin", boot.status === 201, JSON.stringify(boot.data));
const boot2 = await call("/api/admin/bootstrap", { method: "POST", headers: { "x-bootstrap-secret": "smoke-bootstrap-secret-1234" }, body: { name: "مدير ثان", email: "admin2@smoke.local", password: "SmokeAdmin#2026Strong" } });
check("second bootstrap is rejected once an admin exists", boot2.status === 409, JSON.stringify(boot2.data));
const adminLogin = await call("/api/login", { method: "POST", body: { identity: "admin@smoke.local", password: "SmokeAdmin#2026Strong" } });
const admin = adminLogin.token;
check("admin login works", adminLogin.status === 200 && admin.length === 64, JSON.stringify(adminLogin.data));

// 2) Per-account random temporary passwords
const t1 = await call("/api/teachers", { method: "POST", token: admin, body: { name: "معلم الدخان الأول", username: "smoke-teacher-1" } });
const t2 = await call("/api/teachers", { method: "POST", token: admin, body: { name: "معلم الدخان الثاني", username: "smoke-teacher-2" } });
check("teacher 1 gets a random temporary password", t1.status === 201 && typeof t1.data?.temporary_password === "string" && t1.data.temporary_password.length >= 12 && t1.data.temporary_password !== "12345678" && t1.data?.must_change_password === true, JSON.stringify(t1.data));
check("teacher 2 gets a different random temporary password", t2.status === 201 && t2.data?.temporary_password !== t1.data?.temporary_password && t2.data?.temporary_password !== "12345678", JSON.stringify(t2.data));
const t1Login = await call("/api/login", { method: "POST", body: { identity: "smoke-teacher-1", password: t1.data?.temporary_password || "" } });
check("teacher first login forces password change", t1Login.status === 200 && t1Login.data?.user?.must_change_password === true, JSON.stringify(t1Login.data));
const t1Change = await call("/api/me/password", { method: "POST", token: t1Login.token, body: { current_password: t1.data?.temporary_password || "", new_password: "SmokeTeacher#2026New" } });
check("teacher can change temporary password", t1Change.status === 200, JSON.stringify(t1Change.data));
const t1Old = await call("/api/login", { method: "POST", body: { identity: "smoke-teacher-1", password: t1.data?.temporary_password || "" } });
check("old temporary password no longer works after change", t1Old.status === 401, JSON.stringify(t1Old.data));

// 3) School/group/students via API
// insert school+group directly (group creation route needs school id; direct row is a fixture, not app logic)
const schoolId = "school-smoke"; const groupId = "group-smoke";
db.prepare("INSERT OR IGNORE INTO quran_schools (id,name) VALUES (?,?)").run(schoolId, "مدرسة الدخان");
db.prepare("INSERT INTO groups (id,name,school_id,teacher_id,active) VALUES (?,?,?,?,1)").run(groupId, "فوج الدخان", schoolId, t1.data.id);
const groupsList = await call("/api/groups", { token: admin });
check("admin sees the smoke group", groupsList.status === 200 && (groupsList.data || []).some(g => g.id === "group-smoke"), JSON.stringify(groupsList.data).slice(0, 150));
const sA = await call("/api/students", { method: "POST", token: admin, body: { name: "طالب الدخان ألف", username: "smoke-student-a", group_id: groupId } });
const sB = await call("/api/students", { method: "POST", token: admin, body: { name: "طالب الدخان باء", username: "smoke-student-b", group_id: groupId } });
check("students created with distinct temporary passwords", sA.status === 201 && sB.status === 201 && sA.data?.initial_password !== sB.data?.initial_password && sA.data?.initial_password !== "12345678", JSON.stringify({ a: sA.status, b: sB.status }));
const loginStudent = async (u, p) => {
  const l = await call("/api/login", { method: "POST", body: { identity: u, password: p } });
  if (l.data?.user?.must_change_password) {
    await call("/api/me/password", { method: "POST", token: l.token, body: { current_password: p, new_password: p + "Changed#9" } });
    return (await call("/api/login", { method: "POST", body: { identity: u, password: p + "Changed#9" } })).token;
  }
  return l.token;
};
const tokenA = await loginStudent("smoke-student-a", sA.data?.initial_password || "");
const tokenB = await loginStudent("smoke-student-b", sB.data?.initial_password || "");
check("students can log in after forced change", tokenA.length === 64 && tokenB.length === 64);

// 4) Points: fajr awards + audit + idempotency
const today = new Date().toISOString().slice(0, 10);
const f1 = await call("/api/points/activity", { method: "POST", token: admin, body: { student_id: sA.data.id, activity: "fajr", date: today } });
const f2 = await call("/api/points/activity", { method: "POST", token: admin, body: { student_id: sA.data.id, activity: "fajr", date: today } });
const fB = await call("/api/points/activity", { method: "POST", token: admin, body: { student_id: sB.data.id, activity: "fajr", date: today } });
check("fajr award succeeds for A", f1.status === 201, JSON.stringify(f1.data));
const auditCount = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='point_event_award'").get().n;
check("point movements are audited centrally", auditCount >= 2, "point_event_award rows=" + auditCount);
const summaryA = await call("/api/points/summary?student_id=" + sA.data.id, { token: admin });
check("duplicate fajr award does not double-count", Number(summaryA.data?.totals?.achievement || summaryA.data?.totals?.balance || 0) === Number(f1.data?.totals?.achievement || f1.data?.totals?.balance || 0), JSON.stringify({ f1: f1.data?.totals, f2: f2.data?.totals, now: summaryA.data?.totals }));

// 5) Unified ranking: leaderboard ordering matches points; student sees own row only in effort ranking
// A and B both have 30 (fajr). Give A an extra shuruq award so A must lead on points alone.
await call("/api/points/activity", { method: "POST", token: admin, body: { student_id: sA.data.id, activity: "shuruq", date: today } });
const board = await call("/api/leaderboard?group_id=" + groupId, { token: admin });
const rowA = (board.data || []).find(r => r.name.includes("ألف"));
const rowB = (board.data || []).find(r => r.name.includes("باء"));
check("leaderboard ranks by achievement points (A above B after extra award)", board.status === 200 && rowA && rowB && rowA.points > rowB.points && board.data[0].points === rowA.points, JSON.stringify(board.data?.map(r => ({ n: r.name, p: r.points }))));
check("leaderboard rows carry unified score fields", board.data?.every(r => typeof r.points === "number" && r.achievement_points === r.points), JSON.stringify(board.data?.[0]));
const effort = await call("/api/effort/ranking?scope=group&group_id=" + groupId + "&period=weekly", { token: admin });
check("weekly effort ranking agrees on order", effort.status === 200 && (effort.data?.rows || []).length >= 2 && effort.data.rows[0].score >= effort.data.rows[1].score, JSON.stringify(effort.data?.rows?.map(r => r.score)));
const effortStudent = await call("/api/effort/ranking?scope=group&group_id=" + groupId + "&period=weekly", { token: tokenB });
check("student sees only own ranking row", effortStudent.status === 200 && (effortStudent.data?.rows || []).length === 1 && effortStudent.data.rows[0].student_id === sB.data.id, JSON.stringify(effortStudent.data?.rows));

// 6) Cross-student isolation spot checks
const otherHistory = await call("/api/test-history?student_id=" + sA.data.id, { token: tokenB });
check("student B cannot read student A test history", otherHistory.status === 403, JSON.stringify(otherHistory.data));
const fakeAward = await call("/api/points/adjust", { method: "POST", token: tokenB, body: { student_id: sA.data.id, points: 500, reason: "محاولة اختراق", request_id: "smoke-fake-1" } });
check("student cannot adjust points", fakeAward.status === 403, JSON.stringify(fakeAward.data));

// 7) Per-IP login throttle (varying identities to avoid per-identity lockout masking it)
let saw429 = false;
for (let i = 0; i < 130 && !saw429; i++) {
  const r = await call("/api/login", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.77" }, body: { identity: `ghost-${i}@smoke.local`, password: "WrongPass#12345" } });
  if (r.status === 429) saw429 = true;
}
check("per-IP login throttle engages after the ceiling", saw429);
const otherIp = await call("/api/login", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.78" }, body: { identity: "admin@smoke.local", password: "SmokeAdmin#2026Strong" } });
check("a different IP is not throttled", otherIp.status === 200, JSON.stringify(otherIp.data));

console.log(`\n${passed} passed, ${failed} failed.`);
db.close();
if (failed) process.exitCode = 1;
