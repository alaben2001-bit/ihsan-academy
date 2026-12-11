// Educational (tarbawi) levels acceptance checks.
// Pure-logic checks run against src/education-levels.js (the same rules the
// API persists), plus static contract checks for the server block, the
// follow-up UI, the offline queue and the migration. No production data.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EDUCATION_LEVELS,
  EDUCATION_LEVEL_KEYS,
  applyEducationLevelChange,
  buildEducationLevelChange,
  educationLevelEventId,
  educationLevelRecordId,
  normalizeEducationLevelRequestId,
  selectStudentsByCount,
  summarizeEducationLevels
} from "../src/education-levels.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "site/app.js"), "utf8");
const server = fs.readFileSync(path.join(root, "src/index.js"), "utf8");
const moduleSource = fs.readFileSync(path.join(root, "src/education-levels.js"), "utf8");
const migration = fs.readFileSync(path.join(root, "migrations/0018_group_education_levels.sql"), "utf8");
const css = fs.readFileSync(path.join(root, "site/style.css"), "utf8");

let failures = 0;
function check(name, condition) {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  console.log((ok ? "PASS " : "FAIL ") + name);
}
function applyAll(state, changes) {
  return changes.reduce((current, change) => applyEducationLevelChange(current, change).state, state);
}

// --- Approved order ---------------------------------------------------------
check("five levels in the approved order", JSON.stringify(EDUCATION_LEVEL_KEYS) === JSON.stringify(["hifz_ethics", "ethics", "hifz", "new", "warning"]));
check("level labels are exact and ranks ascend", EDUCATION_LEVELS.map(level => level.label).join("|") === "حفظ وأخلاق|أخلاق|حفظ|جديد|تحذير" && EDUCATION_LEVELS.map(level => level.rank).join(",") === "1,2,3,4,5");

// --- Individual assignment --------------------------------------------------
const individual = buildEducationLevelChange({
  requestId: "req-individual-1", groupId: "g1", studentId: "s1", studentName: "أحمد",
  currentLevelKey: null, targetLevelKey: "hifz_ethics", source: "individual",
  actorId: "u1", actorName: "الشيخ", at: "2026-12-10T10:00:00.000Z", date: "2026-12-10"
});
check("individual assignment records previous, new, date and actor", individual.changed
  && individual.event.previous_level_key === null && individual.event.new_level_key === "hifz_ethics"
  && individual.event.date === "2026-12-10" && individual.event.actor_name === "الشيخ"
  && individual.record.level_key === "hifz_ethics");

// --- Moving a student between levels ---------------------------------------
const moved = buildEducationLevelChange({
  requestId: "req-move-0001", groupId: "g1", studentId: "s1", studentName: "أحمد",
  currentLevelKey: "hifz", targetLevelKey: "ethics", source: "individual",
  actorId: "u1", actorName: "الشيخ", at: "2026-12-11T10:00:00.000Z", date: "2026-12-11"
});
check("level move keeps previous level in history", moved.event.previous_level_key === "hifz" && moved.event.new_level === 2 && moved.record.level_key === "ethics");
check("assigning the same level is a no-op", buildEducationLevelChange({ requestId: "req-same-00001", groupId: "g1", studentId: "s1", currentLevelKey: "hifz", targetLevelKey: "hifz" }).changed === false);

// --- Bulk by count: explicit, deterministic, non-random ---------------------
const roster = [
  { id: "s4", name: "سارة" },
  { id: "s3", name: "خالد" },
  { id: "s2", name: "باسم" },
  { id: "s1", name: "أحمد" }
];
const currentByStudent = { s1: "ethics" };
const byCount = selectStudentsByCount(roster, 2, currentByStudent, "ethics");
check("bulk by count skips students already at the target level", !byCount.some(student => student.id === "s1"));
check("bulk by count follows Arabic name order, not input order", byCount.map(student => student.id).join(",") === "s2,s3");
check("bulk by count is repeatable (never random)", selectStudentsByCount(roster, 2, currentByStudent, "ethics").map(student => student.id).join(",") === "s2,s3" && !/Math\.random/.test(moduleSource));
const bulkChanges = byCount.map((student, index) => buildEducationLevelChange({
  requestId: "req-count-0001", groupId: "g1", studentId: student.id, studentName: student.name,
  currentLevelKey: currentByStudent[student.id] || null, targetLevelKey: "ethics", source: "bulk_count", actorId: "u1", actorName: "الشيخ"
}));
check("bulk by count builds one event per selected student", bulkChanges.length === 2 && bulkChanges.every(change => change.event.source === "bulk_count"));

// --- Bulk by selected individuals -------------------------------------------
const picked = ["s4", "s2"];
let bulkState = { current: {}, history: [], seen: new Set() };
bulkState = applyAll(bulkState, picked.map(studentId => buildEducationLevelChange({
  requestId: "req-pick-00001", groupId: "g1", studentId, studentName: roster.find(student => student.id === studentId).name,
  currentLevelKey: null, targetLevelKey: "new", source: "bulk_select", actorId: "u1", actorName: "الشيخ"
})));
check("bulk by individuals assigns exactly the picked students", bulkState.current.s4 === "new" && bulkState.current.s2 === "new" && !bulkState.current.s1 && bulkState.history.length === 2);

// --- Group independence ------------------------------------------------------
check("same student keeps independent records per group", educationLevelRecordId("g1", "s1") !== educationLevelRecordId("g2", "s1"));
const groupBChange = buildEducationLevelChange({
  requestId: "req-group2-001", groupId: "g2", studentId: "s1", currentLevelKey: null, targetLevelKey: "warning", source: "individual"
});
check("a level in one group never rewrites the other group record", groupBChange.record.group_id === "g2" && groupBChange.record_id === educationLevelRecordId("g2", "s1") && groupBChange.event_id !== individual.event_id);

// --- Removal -----------------------------------------------------------------
const removal = buildEducationLevelChange({
  requestId: "req-remove-01", groupId: "g1", studentId: "s4", currentLevelKey: "new", targetLevelKey: null, source: "bulk_remove"
});
check("removal records the previous level and clears the current record", removal.changed && removal.event.new_level_key === null && removal.record === null);
const afterRemoval = applyEducationLevelChange(bulkState, removal);
check("removal deletes only that student current level", afterRemoval.applied && !afterRemoval.state.current.s4 && afterRemoval.state.current.s2 === "new");

// --- Statistics ---------------------------------------------------------------
const summary = summarizeEducationLevels(
  [{ level_key: "hifz_ethics" }, { level_key: "ethics" }, { level_key: "ethics" }, { level_key: "bad_key" }],
  7
);
check("statistics count every level and show unassigned explicitly", summary.counts.hifz_ethics === 1 && summary.counts.ethics === 2 && summary.assigned === 3 && summary.unassigned === 4 && summary.total === 7);
check("statistics levels keep the approved order", summary.levels.map(level => level.key).join(",") === EDUCATION_LEVEL_KEYS.join(","));

// --- Idempotent offline replay / sync ----------------------------------------
check("request ids are validated before any write", normalizeEducationLevelRequestId("short") === "" && normalizeEducationLevelRequestId("valid_request-123") === "valid_request-123");
check("event ids derive from request id and student", educationLevelEventId("req-replay-01", "s1") === "edu_level_evt:req-replay-01:s1");
let syncState = { current: {}, history: [], seen: new Set() };
const firstPlay = applyEducationLevelChange(syncState, individual);
const replay = applyEducationLevelChange(firstPlay.state, individual);
syncState = replay.state;
check("replaying the same offline operation never duplicates it", firstPlay.applied && replay.duplicate && !replay.applied && syncState.history.length === 1 && syncState.current.s1 === "hifz_ethics");
const replayAfterRestart = applyEducationLevelChange(
  { current: syncState.current, history: syncState.history, seen: [...syncState.seen] },
  individual
);
check("sync stays idempotent after a restart with the seen set restored", replayAfterRestart.duplicate && replayAfterRestart.state.history.length === 1);
let invalidThrew = false;
try { buildEducationLevelChange({ requestId: "req-invalid-1", groupId: "g1", studentId: "s1", targetLevelKey: "excellent" }); } catch { invalidThrew = true; }
check("unknown levels are rejected", invalidThrew);

// --- Server contract ----------------------------------------------------------
const apiStart = server.indexOf('if(path==="/api/education-levels"&&method==="GET")');
const apiEnd = server.indexOf("ترقية المستوى: سجل", apiStart);
const apiBlock = apiStart >= 0 && apiEnd > apiStart ? server.slice(apiStart, apiEnd) : "";
check("read endpoint exists and is scoped by group membership", apiBlock.includes('path==="/api/education-levels"&&method==="GET"') && apiBlock.includes("canManageGroup(env,user,groupId)"));
check("assign endpoint requires a request id and validates students in the group", apiBlock.includes('path==="/api/education-levels/assign"&&method==="POST"') && apiBlock.includes("normalizeEducationLevelRequestId") && apiBlock.includes("بعض الطلاب المحددين ليسوا في هذا الفوج"));
check("events are inserted once and current levels upserted", apiBlock.includes("INSERT OR IGNORE INTO academy_records") && apiBlock.includes("group_education_level_events") && apiBlock.includes("group_education_levels") && apiBlock.includes("ON CONFLICT(collection,id)"));
check("level changes never touch points, attendance or memorization", apiBlock.length > 0 && !/pointsTotals|insertPointEvent|awardPointsForEvent|point_events/.test(apiBlock));
check("legacy student level promotion endpoint is preserved", server.includes('path==="/api/students/level"&&method==="POST"'));

// --- Follow-up UI contract -----------------------------------------------------
const eduUiStart = app.indexOf("const EDUCATION_LEVELS_UI");
const eduUiEnd = app.indexOf("async function effortPage", eduUiStart);
const eduUi = eduUiStart >= 0 ? app.slice(eduUiStart, eduUiEnd) : "";
check("levels live in the follow-up page as a fourth door", app.includes('["levels","المستويات التربوية"') && app.includes('if(followUpView==="levels")return educationLevelsPage(host,groups)'));
check("UI shows the five levels, counts, names, search and level filter", ["حفظ وأخلاق", "أخلاق", "حفظ", "جديد", "تحذير"].every(label => app.includes(label)) && eduUi.includes('id="edu-search"') && eduUi.includes('id="edu-filter"') && eduUi.includes("edu-level-lists"));
check("UI explains levels do not affect points or change automatically", eduUi.includes("لا تؤثر في رصيد النقاط") && eduUi.includes("لا تتغير تلقائيًا"));
check("individual, bulk by count and bulk by names are all offered", eduUi.includes('id="edu-ind-apply"') && eduUi.includes('id="edu-count-apply"') && eduUi.includes('id="edu-bulk-apply"') && eduUi.includes("غير عشوائي") && eduUi.includes("الأبجدي"));
check("select-all and partial selection are supported", eduUi.includes('id="edu-select-all"') && eduUi.includes("data-edu-check"));
check("bulk edit and bulk removal require confirmation", eduUi.includes('id="edu-bulk-remove"') && eduUi.includes("إزالة المستوى التربوي") && eduUi.includes("uiConfirm(confirmMessage") && eduUi.includes('source:"bulk_remove"') && eduUi.includes('confirmLabel:"إزالة المستوى"'));
check("history shows previous, new, date and responsible user", eduUi.includes("previous_level_key") && eduUi.includes("actor_name") && eduUi.includes("pointsDate"));
check("offline assignments queue locally and sync without duplication", eduUi.includes("ihsan_edu_levels_pending_v1") && eduUi.includes("flushEducationLevelQueue") && app.includes("assignEducationLevels") && eduUi.includes("request_id"));
check("level styles reuse identity tokens", css.includes(".edu-pill-warning") && css.includes(".edu-pill-hifz_ethics") && css.includes("--gold"));

// --- Migration ------------------------------------------------------------------
check("migration 0018 is additive index-only", migration.includes("CREATE INDEX IF NOT EXISTS idx_records_edu_levels_group_student") && migration.includes("group_education_level_events") && !/^\s*(DELETE|UPDATE|DROP|ALTER)\b/im.test(migration));

console.log("\n" + (failures ? failures + " education-levels check(s) failed." : "All education-levels checks passed."));
if (failures) process.exitCode = 1;
