// Local end-to-end checks for the educational (tarbawi) levels API.
//
// Default mode runs the real Worker fetch handler in-process against a real
// SQLite database with every migration in migrations/ applied (including
// 0018), through a minimal D1-compatible adapter. This avoids depending on
// `wrangler dev` (workerd) being runnable in the current sandbox:
//
//   node scripts/education-levels-local-test.mjs
//
// HTTP mode (against `wrangler dev --port 8788 --var BOOTSTRAP_SECRET:...`):
//   EDU_LEVELS_TEST_BASE=http://127.0.0.1:8788 node scripts/education-levels-local-test.mjs
//
// Additive only: writes inside the local/in-memory database, never production.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const BASE = process.env.EDU_LEVELS_TEST_BASE || "http://127.0.0.1:8788";
const INPROCESS = !process.env.EDU_LEVELS_TEST_BASE;
const BOOTSTRAP_SECRET = process.env.EDU_LEVELS_BOOTSTRAP_SECRET || "test-bootstrap-secret-1234";
const ADMIN = { name: "مدير الاختبار", email: "admin@test.local", password: "TestPassword#2026Strong" };

const results = [];
let failures = 0;
const RUN = Date.now().toString(36).slice(-6);

function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  results.push({ name, ok, detail: ok ? "" : String(detail).slice(0, 800) });
  console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " :: " + String(detail).slice(0, 300)));
}

function academyDate(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return fields.year + "-" + fields.month + "-" + fields.day;
}

// ---------------------------------------------------------------------------
// In-process transport: real Worker + real SQLite + migration files.
// ---------------------------------------------------------------------------
let localDb = null;
let workerFetch = null;
let workerEnv = null;

function normalizeBinds(binds) {
  return binds.map(value => {
    if (value === undefined) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    return value;
  });
}

class FakePrepared {
  constructor(db, sql, binds = []) {
    this.db = db;
    this.sql = sql;
    this.binds = binds;
  }
  bind(...args) { return new FakePrepared(this.db, this.sql, args); }
  async run() {
    const result = this.db.prepare(this.sql).run(...normalizeBinds(this.binds));
    return { success: true, meta: { changes: Number(result.changes || 0), last_row_id: Number(result.lastInsertRowid || 0), duration: 0 } };
  }
  async all() {
    const results = this.db.prepare(this.sql).all(...normalizeBinds(this.binds));
    return { success: true, results: results || [], meta: { duration: 0 } };
  }
  async first(column) {
    const row = this.db.prepare(this.sql).get(...normalizeBinds(this.binds));
    if (!row) return null;
    return column ? (row[column] ?? null) : row;
  }
  async raw() {
    const { results } = await this.all();
    return results.map(row => Object.values(row));
  }
}

class FakeD1 {
  constructor(db) { this.db = db; }
  prepare(sql) { return new FakePrepared(this.db, sql); }
  async batch(statements) {
    const output = [];
    for (const statement of statements || []) output.push(await statement.run());
    return output;
  }
  async exec(sql) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }
}

async function setupInprocess() {
  localDb = new DatabaseSync(":memory:");
  localDb.exec("PRAGMA foreign_keys = ON;");
  const migrationFiles = fs.readdirSync(path.join(ROOT, "migrations")).filter(name => name.endsWith(".sql")).sort();
  for (const file of migrationFiles) {
    localDb.exec(fs.readFileSync(path.join(ROOT, "migrations", file), "utf8"));
  }
  const worker = (await import("../src/index.js")).default;
  workerFetch = worker.fetch.bind(worker);
  workerEnv = {
    DB: new FakeD1(localDb),
    ASSETS: { fetch: async () => new Response("not found", { status: 404 }) },
    BOOTSTRAP_SECRET,
    APP_ENV: "production"
  };
  return migrationFiles.length;
}

async function transportFetch(path, { method = "GET", headers = {}, body } = {}) {
  const finalHeaders = { ...headers };
  if (body !== undefined) finalHeaders["content-type"] = "application/json";
  const bodyText = body === undefined ? undefined : JSON.stringify(body);
  if (INPROCESS) {
    const request = new Request(BASE + path, { method, headers: finalHeaders, body: bodyText });
    return workerFetch(request, workerEnv, { waitUntil() {}, passThroughOnException() {} });
  }
  return fetch(BASE + path, { method, headers: finalHeaders, body: bodyText });
}

async function waitForServer() {
  if (INPROCESS) return;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(BASE + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("local server did not become ready at " + BASE);
}

async function call(path, { method = "GET", token = "", body, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.authorization = "Bearer " + token;
  const response = await transportFetch(path, { method, headers: requestHeaders, body });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, data };
}

async function login(identity, password) {
  const response = await transportFetch("/api/login", { method: "POST", body: { identity, password } });
  const data = await response.json().catch(() => ({}));
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  let token = "";
  for (const cookie of cookies) {
    const match = /__Host-ihsan_session=([a-f0-9]{64})/i.exec(cookie);
    if (match) token = match[1];
  }
  return { status: response.status, data, token };
}

async function loginCleared(identity, password) {
  const first = await login(identity, password);
  if (!first.token) return first;
  if (first.data?.user?.must_change_password || first.data?.must_change_password) {
    const changed = password + "b";
    const change = await call("/api/me/password", { method: "POST", token: first.token, body: { current_password: password, new_password: changed } });
    if (change.status === 200) {
      const second = await login(identity, changed);
      return { ...second, password: changed };
    }
  }
  return { ...first, password };
}

async function main() {
  if (INPROCESS) {
    const count = await setupInprocess();
    const indexRows = localDb.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='academy_records'").all().map(row => row.name);
    check("all migrations applied locally including education-level indexes (" + count + " files)",
      indexRows.includes("idx_records_edu_levels_group_student") && indexRows.includes("idx_records_edu_level_events_group_updated"),
      indexRows.join(","));
  }
  await waitForServer();

  // 1) Admin bootstrap + login
  const bootstrap = await call("/api/admin/bootstrap", { method: "POST", headers: { "x-bootstrap-secret": BOOTSTRAP_SECRET }, body: ADMIN });
  check("admin bootstrap (created or already exists)", [201, 409].includes(bootstrap.status), JSON.stringify(bootstrap.data));
  const adminLogin = await login(ADMIN.email, ADMIN.password);
  check("admin login returns a session token", adminLogin.status === 200 && adminLogin.token.length === 64, JSON.stringify(adminLogin.data));
  const admin = adminLogin.token;
  if (!admin) throw new Error("admin login failed, cannot continue");

  // 2) Two independent groups with roster students
  const groupA = await call("/api/groups", { method: "POST", token: admin, body: { name: "فوج المستويات أ " + RUN } });
  const groupB = await call("/api/groups", { method: "POST", token: admin, body: { name: "فوج المستويات ب " + RUN } });
  check("create two test groups", groupA.status === 201 && groupB.status === 201, JSON.stringify([groupA.data, groupB.data]));
  const groupAId = groupA.data.id, groupBId = groupB.data.id;

  const namesA = ["أحمد " + RUN, "باسم " + RUN, "خالد " + RUN, "سارة " + RUN];
  const rosterA = await call("/api/admin/roster-add", { method: "POST", token: admin, body: { group_id: groupAId, names: namesA } });
  const rosterB = await call("/api/admin/roster-add", { method: "POST", token: admin, body: { group_id: groupBId, names: ["منى " + RUN] } });
  check("add roster students to both groups", rosterA.data?.created === 4 && rosterB.data?.created === 1, JSON.stringify([rosterA.data, rosterB.data]));

  const studentsA = (await call("/api/students?group_id=" + encodeURIComponent(groupAId), { token: admin })).data || [];
  const studentsB = (await call("/api/students?group_id=" + encodeURIComponent(groupBId), { token: admin })).data || [];
  const byNameA = Object.fromEntries(studentsA.map(student => [student.name, student]));
  const studentB = studentsB[0];
  check("rosters return the created students", namesA.every(name => byNameA[name]) && Boolean(studentB), JSON.stringify(studentsA.map(s => s.name)));
  const s1 = byNameA[namesA[0]], s2 = byNameA[namesA[1]], s3 = byNameA[namesA[2]], s4 = byNameA[namesA[3]];

  const getLevels = async (groupId, token = admin) => call("/api/education-levels?group_id=" + encodeURIComponent(groupId), { token });
  const levelOf = (payload, studentId) => (payload?.levels || []).find(row => row.student_id === studentId)?.level_key || null;
  const assign = (body, token = admin) => call("/api/education-levels/assign", { method: "POST", token, body });

  // 3) Empty state + points baseline
  const empty = await getLevels(groupAId);
  check("fresh group starts with no levels and full unassigned count", empty.status === 200 && empty.data.levels.length === 0 && empty.data.stats.unassigned === 4 && empty.data.stats.total === 4, JSON.stringify(empty.data?.stats));
  const pointsBefore = await call("/api/points/summary?student_id=" + encodeURIComponent(s1.id), { token: admin });

  // 4) Individual assignment
  const individualBody = { group_id: groupAId, student_ids: [s1.id], level_key: "hifz_ethics", source: "individual", reason: "اختبار فردي", request_id: "edu-local-ind-" + RUN };
  const individual = await assign(individualBody);
  check("individual assignment applies once", individual.status === 201 && individual.data.applied.join(",") === s1.id && individual.data.duplicates.length === 0, JSON.stringify(individual.data));
  const afterIndividual = await getLevels(groupAId);
  const history1 = (afterIndividual.data.history || []).find(row => row.student_id === s1.id);
  check("individual level, stats and history are stored", levelOf(afterIndividual.data, s1.id) === "hifz_ethics"
    && afterIndividual.data.stats.counts.hifz_ethics === 1
    && history1?.previous_level_key === null && history1?.new_level_key === "hifz_ethics"
    && history1?.date === academyDate(0) && Boolean(history1?.actor_name), JSON.stringify(history1));

  // 5) Offline-style replay with the same request_id must not duplicate
  const replay = await assign(individualBody);
  const afterReplay = await getLevels(groupAId);
  const s1HistoryCount = (afterReplay.data.history || []).filter(row => row.student_id === s1.id).length;
  check("replaying the same request_id is a duplicate, not a new event", [200, 201].includes(replay.status) && replay.data.applied.length === 0 && (replay.data.duplicates.join(",") === s1.id || replay.data.unchanged.join(",") === s1.id) && s1HistoryCount === 1 && levelOf(afterReplay.data, s1.id) === "hifz_ethics", "status=" + replay.status + " dupEq=" + (replay.data.duplicates.join(",") === s1.id) + " unchEq=" + (replay.data.unchanged.join(",") === s1.id) + " hist=" + s1HistoryCount + " level=" + levelOf(afterReplay.data, s1.id) + " appliedLen=" + replay.data.applied.length);

  // 6) Points are untouched by level changes
  const pointsAfter = await call("/api/points/summary?student_id=" + encodeURIComponent(s1.id), { token: admin });
  const totals = response => JSON.stringify([response.data?.totals?.achievement, response.data?.totals?.store, response.data?.totals?.balance]);
  check("level assignment does not change point totals", totals(pointsBefore) === totals(pointsAfter), totals(pointsAfter) + " vs " + totals(pointsBefore));

  // 7) Move a student to another level (warning = follow-up classification)
  const move = await assign({ group_id: groupAId, student_ids: [s1.id], level_key: "warning", source: "individual", request_id: "edu-local-move-" + RUN });
  const afterMove = await getLevels(groupAId);
  const moveEvent = (afterMove.data.history || []).find(row => row.student_id === s1.id && row.new_level_key === "warning");
  check("moving levels records the previous level", move.status === 201 && levelOf(afterMove.data, s1.id) === "warning" && moveEvent?.previous_level_key === "hifz_ethics", JSON.stringify(moveEvent));

  // Replaying the ORIGINAL offline operation after the move must not rewind it.
  const replayOld = await assign(individualBody);
  const afterReplayOld = await getLevels(groupAId);
  check("replaying an old request after a move does not rewind the level", replayOld.status === 201 && replayOld.data.applied.length === 0 && replayOld.data.duplicates.join(",") === s1.id && levelOf(afterReplayOld.data, s1.id) === "warning", JSON.stringify(replayOld.data));

  // 8) Bulk by selected individuals
  const bulkPick = await assign({ group_id: groupAId, student_ids: [s2.id, s3.id], level_key: "ethics", source: "bulk_select", request_id: "edu-local-pick-" + RUN });
  const afterPick = await getLevels(groupAId);
  check("bulk by individuals assigns exactly the picked students", bulkPick.data.applied.length === 2 && levelOf(afterPick.data, s2.id) === "ethics" && levelOf(afterPick.data, s3.id) === "ethics" && levelOf(afterPick.data, s4.id) === null, JSON.stringify(bulkPick.data));

  // 9) Bulk by count: client-side deterministic selection, then one assign call
  const eligible = studentsA.filter(student => levelOf(afterPick.data, student.id) !== "ethics")
    .slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "ar", { sensitivity: "base" }) || String(a.id).localeCompare(String(b.id)))
    .slice(0, 1);
  const bulkCount = await assign({ group_id: groupAId, student_ids: eligible.map(student => student.id), level_key: "ethics", source: "bulk_count", request_id: "edu-local-count-" + RUN });
  const afterCount = await getLevels(groupAId);
  check("bulk by count assigns the deterministic first eligible student", bulkCount.data.applied.join(",") === eligible.map(student => student.id).join(",") && eligible.every(student => levelOf(afterCount.data, student.id) === "ethics"), JSON.stringify({ eligible: eligible.map(s => s.name), applied: bulkCount.data.applied }));

  // 10) Bulk removal with history
  const removal = await assign({ group_id: groupAId, student_ids: [s2.id, s3.id], level_key: null, source: "bulk_remove", request_id: "edu-local-remove-" + RUN });
  const afterRemoval = await getLevels(groupAId);
  const removalEvent = (afterRemoval.data.history || []).find(row => row.student_id === s2.id && row.new_level_key === null);
  check("bulk removal clears levels and records previous values", removal.data.applied.length === 2 && levelOf(afterRemoval.data, s2.id) === null && removalEvent?.previous_level_key === "ethics", JSON.stringify(removalEvent));

  // 11) Group independence
  const assignB = await assign({ group_id: groupBId, student_ids: [studentB.id], level_key: "new", source: "individual", request_id: "edu-local-groupb-" + RUN });
  const levelsB = await getLevels(groupBId);
  const levelsAAgain = await getLevels(groupAId);
  check("groups keep independent levels", assignB.status === 201 && levelOf(levelsB.data, studentB.id) === "new" && levelsB.data.stats.counts.new === 1 && levelOf(levelsAAgain.data, s1.id) === "ethics" && levelsAAgain.data.stats.counts.new === 0 && levelsAAgain.data.stats.counts.ethics === 1, JSON.stringify({ b: levelsB.data?.stats, a: levelsAAgain.data?.stats }));

  // 12) Validation and permission negatives
  const noRequestId = await assign({ group_id: groupAId, student_ids: [s1.id], level_key: "hifz" });
  check("missing request_id is rejected", noRequestId.status === 400, JSON.stringify(noRequestId.data));
  const badLevel = await assign({ group_id: groupAId, student_ids: [s1.id], level_key: "excellent", request_id: "edu-local-badlevel-" + RUN });
  check("unknown level is rejected", badLevel.status === 400, JSON.stringify(badLevel.data));
  const wrongGroup = await assign({ group_id: groupBId, student_ids: [s1.id], level_key: "hifz", request_id: "edu-local-wronggroup-" + RUN });
  check("student from another group is rejected", wrongGroup.status === 400, JSON.stringify(wrongGroup.data));
  const noToken = await getLevels(groupAId, "");
  check("reading levels without a session is rejected", [401, 403].includes(noToken.status), String(noToken.status));

  // 13) Student and unrelated-teacher permissions
  const studentUsername = "edu-student-" + RUN;
  const account = await call("/api/students/" + encodeURIComponent(s4.id) + "/account", { method: "POST", token: admin, body: { username: studentUsername, password: "StudentPass#2026" } });
  check("create student login for permission checks", account.status === 201, JSON.stringify(account.data));
  const studentSession = await loginCleared(studentUsername, "StudentPass#2026");
  const studentRead = await getLevels(groupAId, studentSession.token);
  const studentWrite = await assign({ group_id: groupAId, student_ids: [s4.id], level_key: "hifz", request_id: "edu-local-student-" + RUN }, studentSession.token);
  check("students cannot read or write group levels", studentRead.status === 403 && studentWrite.status === 403, JSON.stringify([studentRead.status, studentWrite.status]));

  const teacherUsername = "edu-teacher-" + RUN;
  const teacherCreated = await call("/api/teachers", { method: "POST", token: admin, body: { name: "معلم اختبار " + RUN, username: teacherUsername } });
  const teacherTemp = teacherCreated.data?.temporary_password || "";
  check("create unrelated teacher for permission checks", teacherCreated.status === 201 && Boolean(teacherTemp), JSON.stringify(teacherCreated.data));
  if (teacherTemp) {
    const teacherSession = await loginCleared(teacherUsername, teacherTemp);
    const teacherRead = await getLevels(groupAId, teacherSession.token);
    const teacherWrite = await assign({ group_id: groupAId, student_ids: [s4.id], level_key: "hifz", request_id: "edu-local-teacher-" + RUN }, teacherSession.token);
    check("a teacher outside the group cannot read or write its levels", teacherRead.status === 403 && teacherWrite.status === 403, JSON.stringify([teacherRead.status, teacherWrite.status]));
  }

  const failed = results.filter(result => !result.ok);
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " education-levels local checks passed.");
  if (failed.length) process.exitCode = 1;
}

main().catch(error => {
  console.error("education-levels-local-test crashed:", error);
  process.exitCode = 1;
});
