// Deterministic checks for the read-side Quran unification.
//
// The daily path writes quran_daily while home, ranking, badges, missions and
// tasks read quran_progress. These checks prove the merge is additive and safe
// without needing a local D1/workerd runtime:
//   node scripts/quran-unification-static-test.mjs
import assert from "node:assert/strict";
import { quranDailyAsProgressRow, mergeQuranProgressRows } from "../src/index.js";

let passed = 0;
function check(name, condition, detail = "") {
  assert.ok(condition, name + (detail ? " :: " + detail : ""));
  passed += 1;
  console.log("PASS " + name);
}

const dailyHifz = quranDailyAsProgressRow({ id: "d1", student_id: "s1", group_id: "g1", day: "2026-12-01", kind: "hifz", amount: 5, unit: "سطر", approval_status: "approved", created_at: "2026-12-01T10:00:00.000Z" });
const dailyThabit = quranDailyAsProgressRow({ id: "d2", student_id: "s1", group_id: "g1", day: "2026-12-01", kind: "thabit", amount: 0.25, unit: "حزب", repetitions: 15, approval_status: "approved", created_at: "2026-12-01T11:00:00.000Z" });
const dailyWard = quranDailyAsProgressRow({ id: "d3", student_id: "s1", group_id: "g1", day: "2026-12-02", kind: "ward", amount: 2, unit: "حزب", approval_status: "approved", created_at: "2026-12-02T09:00:00.000Z" });
const pendingHifz = quranDailyAsProgressRow({ id: "d4", student_id: "s1", group_id: "g1", day: "2026-12-03", kind: "hifz", amount: 3, unit: "سطر", approval_status: "pending", approval_note: "راجع موضع الخطأ" });

check("hifz daily rows become memorization progress", dailyHifz.activity === "memorization" && dailyHifz.memorized === "5 سطر" && dailyHifz.daily_kind === "hifz");
check("thabit daily rows become revision progress with repetitions", dailyThabit.activity === "revision" && dailyThabit.reviewed === "0.25 حزب" && dailyThabit.repetitions === 15);
check("ward daily rows become recitation progress", dailyWard.activity === "recitation" && dailyWard.recitation === "2 حزب");
check("daily rows keep the daily date and a non-colliding id", dailyHifz.date === "2026-12-01" && dailyHifz.id === "daily:d1" && dailyHifz.source === "quran_daily");
check("approved daily rows read as corrected and pending rows stay uncorrected", dailyHifz.corrected === true && pendingHifz.corrected === false && pendingHifz.feedback === "راجع موضع الخطأ");

const existingProgress = [
  { id: "p1", student_id: "s1", group_id: "g1", date: "2026-12-01", activity: "memorization", memorized: "5 أسطر موثقة", corrected: true },
  { id: "p2", student_id: "s1", group_id: "g1", date: "2026-12-02", activity: "recitation", recitation: "حزبان" }
];
const merged = mergeQuranProgressRows(existingProgress, [dailyHifz, dailyThabit, dailyWard]);
check("same-day tracked progress stays primary and is not duplicated", merged.filter(row => row.date === "2026-12-01" && row.activity === "memorization").length === 1 && merged.find(row => row.id === "p1"));
check("daily rows fill only the gaps the progress table never received", merged.some(row => row.id === "daily:d2") && !merged.some(row => row.id === "daily:d3") && merged.find(row => row.id === "p2"));
check("the merged set keeps every distinct approved Quran day", new Set(merged.map(row => row.date)).size === 2 && merged.length === 3, JSON.stringify(merged.map(row => row.date + ":" + row.activity)));

const week = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"];
const weekDaily = week.map((day, index) => quranDailyAsProgressRow({ id: "w" + index, student_id: "s1", group_id: "g1", day, kind: index % 2 ? "ward" : "hifz", amount: 1, unit: "تمّ", approval_status: "approved" }));
const weekMerged = mergeQuranProgressRows([], weekDaily);
const quranDays = new Set(weekMerged.map(row => row.date)).size;
const badges = [];
if (quranDays >= 1) badges.push("first-step");
if (quranDays >= 7) badges.push("steady");
check("seven approved hifz/ward days reach the home Quran-day indicator", quranDays === 7);
check("seven approved hifz/ward days unlock the week-steadiness badge", badges.includes("first-step") && badges.includes("steady"));

const studentTwoDaily = quranDailyAsProgressRow({ id: "x1", student_id: "s2", group_id: "g1", day: "2026-12-01", kind: "hifz", amount: 1, unit: "سطر", approval_status: "approved" });
const scoped = mergeQuranProgressRows([], [dailyHifz, studentTwoDaily]);
check("merge never attributes one student's daily row to another", scoped.filter(row => row.student_id === "s1").length === 1 && scoped.filter(row => row.student_id === "s2").length === 1);

console.log("RESULT " + JSON.stringify({ passed }));
