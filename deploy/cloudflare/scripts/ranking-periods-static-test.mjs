import fs from "node:fs";
import assert from "node:assert/strict";

const server = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../site/app.js", import.meta.url), "utf8");

const rankStart = server.indexOf('if(path==="/api/effort/ranking"&&method==="GET")');
const rankEnd = server.indexOf('if(path==="/api/attendance"&&method==="GET")', rankStart);
assert(rankStart >= 0 && rankEnd > rankStart, "ranking endpoint must exist as a bounded route");
const ranking = server.slice(rankStart, rankEnd);

for (const period of ['"weekly"', '"monthly"', '"yearly"']) {
  assert(ranking.includes(period), `ranking must support ${period}`);
}
for (const scope of ['"academy"', '"group"', '"team"']) {
  assert(ranking.includes(scope), `ranking must support ${scope}`);
}
for (const metric of ['"attendance"', '"wird"', '"thabit"', '"bring"', '"memorization"']) {
  assert(ranking.includes(metric), `ranking metric missing: ${metric}`);
}
assert(server.includes("async function pointsByStudentInRange"), "period points must load through the chunked helper");
assert(server.includes("kind='achievement'") && ranking.includes("pointsByStudentInRange(env,studentIds,fromDate,toDate)"), "ranking must use achievement points only");
assert(server.includes("reversed_at IS NULL"), "ranking must exclude reversed events");
assert(server.includes("event_type<>'store_redemption'"), "ranking must exclude store redemptions");
assert(server.includes("awarded_date>=? AND awarded_date<=?"), "ranking must use the selected period");
assert(ranking.includes("total_count:rankedRows.length"), "ranking must return the full scope count");
assert(ranking.includes("rankedRows.filter(row=>row.student_id===user.student_id)"), "student response must expose only the student's own row");
assert(ranking.includes("studentId!==user.student_id"), "student must not query another student's team ranking");

const profileStart = app.indexOf("async function studentProfile");
const profileEnd = app.indexOf("\nfunction printReportWindow", profileStart);
assert(profileStart >= 0 && profileEnd > profileStart, "student profile must exist");
const profile = app.slice(profileStart, profileEnd);
for (const scope of ['"academy"', '"group"', '"team"']) {
  assert(profile.includes(scope), `student profile ranking scope missing: ${scope}`);
}
for (const period of ['value="weekly"', 'value="monthly"', 'value="yearly"']) {
  assert(profile.includes(period), `student profile period missing: ${period}`);
}
assert(profile.includes("rank_change"), "student profile must show previous-period rank movement");
assert(profile.includes('/quran/summary'), "student profile must load the dedicated daily Quran log");
assert(profile.includes("سجل الحفظ اليومي"), "student profile must show daily memorization, تثبيت and ورد history");
const quranSummaryStart = server.indexOf('if(path==="/api/quran/summary"&&method==="GET")');
const quranSummaryEnd = server.indexOf('if(path==="/api/curriculum"&&method==="GET")', quranSummaryStart);
assert(quranSummaryStart >= 0 && quranSummaryEnd > quranSummaryStart, "daily Quran summary endpoint must exist");
assert(server.slice(quranSummaryStart, quranSummaryEnd).includes("FROM quran_daily"), "daily Quran summary must read the dedicated quran_daily ledger");

const rankingPageStart = app.indexOf("async function effortRankingPage");
const rankingPageEnd = app.indexOf("function bulkRosterPage", rankingPageStart);
assert(rankingPageStart >= 0 && rankingPageEnd > rankingPageStart, "ranking page must exist");
const rankingPage = app.slice(rankingPageStart, rankingPageEnd);
for (const scope of ['value="academy"', 'value="group"', 'value="team"']) {
  assert(rankingPage.includes(scope), `ranking page scope selector missing: ${scope}`);
}
assert(rankingPage.includes("URLSearchParams"), "ranking page must build encoded scope queries");

const adjustStart = server.indexOf('if(path==="/api/points/adjust"&&method==="POST")');
const adjustEnd = server.indexOf('if(path==="/api/points/streak"&&method==="GET")', adjustStart);
assert(adjustStart >= 0 && adjustEnd > adjustStart, "general points adjustment route must exist");
const adjustment = server.slice(adjustStart, adjustEnd);
assert(adjustment.includes("request_id"), "manual adjustment must require an idempotency key");
assert(adjustment.includes("totals.store||0)+delta<0"), "manual adjustment must prevent the store balance from becoming negative");
assert(adjustment.includes('const adjustmentKinds=delta<0?["store"]:POINT_KINDS;'), "negative adjustments must affect the store ledger only");
assert(!/kind:"achievement"[^]*?points:delta/.test(adjustment), "negative adjustments must never reduce achievement points");
assert(adjustment.includes("event_type:\"general_adjustment\""), "manual adjustment must use its own event type");
assert(!adjustment.includes('saveRecord(env,"quran_progress"'), "manual adjustment must not modify Quran progress history");

console.log("Ranking period and points-separation static checks passed.");


const leaderboardStart = server.indexOf('if(path==="/api/leaderboard"&&method==="GET")');
const leaderboardEnd = server.indexOf("// الاقتصاد التعليمي: النقاط والمتجر", leaderboardStart);
assert(leaderboardStart >= 0 && leaderboardEnd > leaderboardStart, "overall leaderboard endpoint must exist");
const leaderboard = server.slice(leaderboardStart, leaderboardEnd);
assert(leaderboard.includes("achievementPointsByStudent"), "overall leaderboard must load actual achievement-point totals");
assert(server.includes("async function achievementPointsForStudents") && server.includes("kind='achievement'") && server.includes("reversed_at IS NULL") && leaderboard.includes("achievementPointsForStudents(env,roster.map(st=>st.id),Number(cutover?.active)===1)"), "achievement ranking must use valid, non-reversed achievement ledger events through the chunked helper");
assert(leaderboard.includes("achievement_points:Number(achievementPointsByStudent.get(st.id)||0)"), "overall leaderboard rows must expose actual achievement points");

const leaderboardPageStart = app.indexOf("async function leaderboardPage");
const leaderboardPageEnd = app.indexOf("\n\nasync function sheikhCheckPage", leaderboardPageStart);
assert(leaderboardPageStart >= 0 && leaderboardPageEnd > leaderboardPageStart, "overall leaderboard page must exist");
const leaderboardPage = app.slice(leaderboardPageStart, leaderboardPageEnd);
assert(leaderboardPage.includes('["achievement_points","نقاط الإنجاز الفعلية"]'), "overall ranking must offer actual achievement points as a sort option");
assert(leaderboardPage.includes("نقاط الإنجاز</th>"), "overall ranking must display actual achievement points separately from its normalized score");

const css = fs.readFileSync(new URL("../site/style.css", import.meta.url), "utf8");
assert(css.includes("Mobile navigation is part of the workspace layout, not a fixed overlay."), "mobile navigation must use the workspace layout");
assert(css.includes(".app-authenticated .mobile-primary-nav{\n   position:relative!important;"), "mobile primary navigation must not be fixed over content");
assert(app.includes("</div>'+mobilePrimaryMarkup()+'</section></div>'+mobileMoreMarkup();"), "mobile navigation must be nested inside the workspace after the scrollable content");

// ---------------------------------------------------------------------------
// Eight independent contract checks for points, periods, permissions and
// legacy/cutover. They extend this existing suite rather than adding a second
// test framework.
// ---------------------------------------------------------------------------
const safeStoreStart = server.indexOf('if(path==="/api/store/redeem"&&method==="POST")');
const safeStoreEnd = server.indexOf('if(path==="/api/store/redemptions"&&method==="GET")', safeStoreStart);
assert(safeStoreStart >= 0 && safeStoreEnd > safeStoreStart, "store redemption route must exist");
const redemption = server.slice(safeStoreStart, safeStoreEnd);

// 1. Redemption lowers the store balance only.
assert(redemption.includes('event_type:"store_redemption",kind:"store",points:-Number(item.cost)'), "1. redemption must debit the store ledger only");
assert(!/event_type:"store_redemption"[^]*?kind:"achievement"/.test(redemption), "1. redemption must never write an achievement event");

// 2. No negative achievement event can be created or used.
assert(adjustment.includes('delta<0&&totals.mode!=="separate"'), "2. a negative adjustment before cutover must be rejected");
assert(adjustment.includes('totals.store||0)+delta<0'), "2. a negative adjustment must not overdraw the store balance");
assert(adjustment.includes('const adjustmentKinds=delta<0?["store"]:POINT_KINDS;'), "2. negative movements are store-only, so achievement can never go negative");
assert(server.includes('event_type==="store_redemption")return fail(409'), "2. store redemptions must be reversed through redemption decisions, not point reversal");

// 3. Achievement accumulates independently of store spending.
assert(server.includes("pointsByStudentInRange") && ranking.includes("pointsByStudentInRange(env,studentIds,fromDate,toDate)") && !ranking.includes("kind='store'"), "3. period ranking must sum achievement points only");
assert(server.includes("const POINT_KINDS = [\"achievement\", \"store\"]"), "3. the ledger keeps achievement and store as separate kinds");
assert(!/-Number\(item\.cost\)[^]*?kind='achievement'/.test(redemption), "3. spending a reward must not subtract achievement points");

// 4. Period boundaries are contiguous and never overlap.
assert(ranking.includes("fromDate=addCalendarDays(today,-offset);previousFrom=addCalendarDays(fromDate,-7);previousTo=addCalendarDays(previousFrom,offset);"), "4. weekly current and previous windows must be contiguous");
assert(ranking.includes('fromDate=today.slice(0,7)+"-01";') && ranking.includes("const priorEnd=addCalendarDays(fromDate,-1)"), "4. the monthly window must start on day one and end before it for the previous window");
assert(ranking.includes('fromDate=year+"-01-01";previousFrom=(year-1)+"-01-01";'), "4. the yearly window must be bounded to the calendar year");

// 5. Comparison uses the real previous window and never invents a value.
assert(ranking.includes("previousRanks.has(row.student_id)?previousRanks.get(row.student_id)-row.rank:null"), "5. rank movement must be null when the previous window has no data");
assert(!/rank_change:[^,}]*\|\|0/.test(ranking), "5. missing previous-period data must not be coerced to zero");
assert(server.includes("awarded_date>=? AND awarded_date<=?") && ranking.includes("pointsByStudentInRange(env,studentIds,previousFrom,previousTo)"), "5. both current and previous totals must be bounded by real dates");

// 6. Scope permissions are enforced for academy, group and team.
assert(ranking.includes('if(!groupId||!await canManageGroup(env,user,groupId)&&!(user.role==="student"&&user.group_id===groupId))return fail(403'), "6. group scope must require an authorized group");
assert(ranking.includes('if(user.role==="student"&&user.student_id!==studentId)return fail(403'), "6. a student must not query another student's team ranking");
assert(ranking.includes('const visibleRows=user.role==="student"?rankedRows.filter(row=>row.student_id===user.student_id):rankedRows;'), "6. student responses must be filtered to the student's own row");

// 7. The two ranking routes stay separate.
assert(ranking.includes("pointsByStudentInRange(env,studentIds,fromDate,toDate)") && !ranking.includes("achievementPointsForStudents") && !ranking.includes("achievementPointsByStudent"), "7. /api/effort/ranking must not reuse the overall leaderboard aggregation");
assert(leaderboard.includes("achievementPointsByStudent") && !leaderboard.includes("previous_from_date"), "7. /api/leaderboard must not take over period/previous-window responsibilities");

// 8. Legacy and cutover stay explicit, with no invented conversion factor.
assert(server.includes('if(Number(cutover?.active)!==1) return legacyTotals();') && server.includes("point_balance_cutovers"), "8. legacy and cutover modes must be chosen explicitly");
assert(server.includes("INSERT OR IGNORE") && server.includes("point_balance_cutovers"), "8. a cutover snapshot must be idempotent, never a silent rewrite");
assert(!/(achievement|store)\s*=\s*Number\([^)]*\)\s*[*/]\s*[1-9]/.test(server), "8. no conversion arithmetic may be applied to legacy balances");
assert(server.includes("const achievement=Number(row?.achievement||0);") && server.includes("const store=Number(row?.store||0);"), "8. separated totals must be read from the real ledger");

assert(server.includes("const chunkIds = (ids, size = 50)"), "D1 bound-parameter guard must chunk id lists to 50 per query");
assert(ranking.includes("countOpenMakeupsByStudent(env,studentIds)"), "open-makeup counts must be chunked by student id");
assert(ranking.includes('recordsForGroups(env,"effort_logs",groupIds)'), "group record reads must be chunked by group id");
assert(!ranking.includes(".bind(...studentIds"), "ranking endpoint must not bind an unbounded student id list");
assert(!leaderboard.includes(".bind(...roster.map(st=>st.id))"), "leaderboard must not bind an unbounded roster id list");
for (const key of ["attendance", "wird", "thabit", "bring", "memorization"]) {
  assert(rankingPage.includes('["' + key + '"'), `ranking page must display the server metric ${key}`);
}
assert(!rankingPage.includes('["effort","المتابعة اليدوية"]'), "ranking page must not read a metric the server never returns");
assert(rankingPage.includes("row.metrics[m[0]]==null"), "unavailable metrics must render as unavailable, never as undefined%");

console.log("Eight points/ranking/permission/legacy contract checks passed.");
console.log("D1 chunking and ranking metric alignment checks passed.");
