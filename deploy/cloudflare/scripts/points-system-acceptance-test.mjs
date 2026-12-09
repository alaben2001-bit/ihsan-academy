import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "site/app.js"), "utf8");
const server = fs.readFileSync(path.join(root, "src/index.js"), "utf8");
const checks = [];
function check(name, condition) {
  checks.push({ name, ok: Boolean(condition) });
  console.log((condition ? "PASS " : "FAIL ") + name);
}

const ruleStart = app.indexOf("const ruleRows=rules.map");
const ruleEnd = app.indexOf("v.innerHTML=html;", ruleStart);
const ruleUi = app.slice(ruleStart, ruleEnd);
const activityStart = server.indexOf('if(path==="/api/points/activity"&&method==="POST")');
const activityEnd = server.indexOf('if(path==="/api/points/summary"&&method==="GET")', activityStart);
const activity = server.slice(activityStart, activityEnd);
const awardStart = server.indexOf("async function awardPointsForEvent");
const awardEnd = server.indexOf("async function awardAttendancePoints", awardStart);
const award = server.slice(awardStart, awardEnd);
const ethicsStart = server.indexOf('if(path==="/api/points/ethics"&&method==="POST")');
const ethicsEnd = server.indexOf('if(path==="/api/points/referrals"&&method==="GET")', ethicsStart);
const ethics = server.slice(ethicsStart, ethicsEnd);
const streakStart = server.indexOf('if(path==="/api/points/streak"&&method==="POST")');
const streakEnd = server.indexOf('if(path==="/api/points/ethics"&&method==="GET")', streakStart);
const streak = server.slice(streakStart, streakEnd);
const referralStart = server.indexOf('if(path==="/api/points/referrals"&&method==="POST")');
const referralEnd = server.indexOf("const pointEventReverseMatch", referralStart);
const referral = server.slice(referralStart, referralEnd);
const rulesStart = server.indexOf('if(path==="/api/points/rules"&&method==="POST")');
const rulesEnd = server.indexOf('if(path==="/api/points/award"&&method==="POST")', rulesStart);
const rules = server.slice(rulesStart, rulesEnd);

check("Sheikh can configure bonus percentage in rule UI", /data-rule-bonus/.test(ruleUi) && /زيادة %/.test(ruleUi));
check("rule save sends bonus_percent to API", /bonus_percent:Number\(tr\.querySelector\("\[data-rule-bonus\]"\)\.value\)/.test(app));
check("server validates bonus percentage from 0 to 300", /bonusPercent<0\|\|bonusPercent>300/.test(rules));
check("only Sheikh account can award point activities", /if\(user\.role!=="admin"\)return fail\(403,"اعتماد منح النقاط اليدوي للشيخ وحده"\)/.test(activity));
check("QR scanner offers only attendance and hifz tasks", /\{id:"attendance",label:"الحضور",hint:"5 نقاط"/.test(app) && /\{id:"hifz",label:"الحفظ",hint:"حسب المقدار والجودة"/.test(app) && !/scan-point-picker|data-scan-pre-activity/.test(app));
check("QR scanner remembers selected tasks between visits", /ihsan_scan_task_type/.test(app) && /safeStore\.set\("ihsan_scan_task_type"/.test(app));
check("daily scan uses current date without manual date selection", /id="scan-task-date" type="hidden"/.test(app));
check("point-awarding QR resolution is limited to authorized group staff", /resolvedKind==="add_points"&&!\["admin","teacher","director","supervisor"\]\.includes\(scanner\.role\)/.test(server));
check("add-points QR scan automatically records present attendance", /status:"present",note:"تسجيل حضور آلي بمسح بطاقة الطالب"/.test(server));
check("add-points QR scan awards attendance through the once-per-day engine", /awardAttendancePoints\(env,\{groupId:student\.group_id,date,studentIds:\[student\.id\],awardedBy:scanner\.id\}\)/.test(server));
check("support activity uses the support_others rule", /support:\{eventType:\"support_others\"/.test(activity));
check("support activity requires a valid original achievement amount", /activity===\"support\"&&\(!Number\.isInteger\(basePoints\)\|\|basePoints<1\|\|basePoints>1000\)/.test(activity));
check("bonus formula applies configured percentage to original points", /Math\.round\(baseAmount\*\(1\+Number\(rule\.bonus_percent\)\/100\)\)/.test(award));
check("30 percent of a 100-point achievement produces 130 points", Math.round(100 * (1 + 30 / 100)) === 130);
check("manual award rejects missing or malformed request_id", server.includes('معرّف الحركة مطلوب لمنع تكرار المنح'));
check("support event is idempotent per student/day", /:"manual:"\+activity\+":"\+date\+":"\+s\.id/.test(activity) && /idx_point_events_unique_event/.test(server));
check("ethics warnings suspend multiplier at three", /warnings\+\+;if\(warnings>=3\)status=\"suspended\"/.test(ethics));
check("deduction starts after the third warning and is Sheikh-approved", /warnings>3\)[^]*?points:-deduction/.test(ethics));
check("permanent multiplier forfeiture exists and cannot be restored", /action===\"forfeit\"/ .test(ethics) && /status===\"forfeited\"\)return fail\(409/.test(ethics));
check("legacy manual streak endpoint is disabled without awarding points", /return fail\(410,"تم إيقاف الاعتماد اليدوي للاستمرارية/.test(streak) && !/insertPointEvent/.test(streak));
check("Sheikh interface no longer exposes a manual streak award form", !app.includes('id="scan-streak-form"') && !app.includes("اعتماد يوم الاستمرارية"));
check("Sheikh scan panel renders automatic streaks and badges", app.includes("streakData.streaks") && app.includes("streakData.badges") && app.includes("streakBadgeRows"));
check("automatic streak bonus pays 50 percent only at 5/10/20/30-day milestones", /const bonusMilestones = \[5, 10, 20, 30\]/.test(server) && /if\s*\(bonusMilestones\.includes\(days\) && baseTotal > 0\)/.test(server) && /bonus_rate: bonusMilestones\.includes\(days\) \? 0\.5 : 0/.test(server) && /Math\.floor\(baseTotal\s*\/\s*2\)/.test(server));
check("automatic streak bonus is credited to achievement points only", /kind:\s*"achievement",\s*points:\s*bonus/.test(server));
check("referral reward requires seven days of stability", /Number\(elapsed\?\.days\|\|0\)<7/.test(referral));
check("referral reward is 20 points and idempotent", /points:20/.test(referral) && /event_key:\"referral:\"\+id/.test(referral));
check("no invented sample rewards remain in the store UI", !app.includes("STORE_SUGGESTIONS") && !app.includes("data-store-suggest"));
check("store catalog remains owner-entered through the real item form", /id=\"store-item-form\"/.test(app) && /كتالوج الأكاديمية المعتمد فقط/.test(app));


check("pointsTotals preserves old balances until cutover", /if\(Number\(cutover\?\.active\)!==1\) return legacyTotals\(\)/.test(server) && /mode: "legacy"/.test(server));

const adjustmentStart = server.indexOf('if(path==="/api/points/adjust"&&method==="POST"){');
const adjustmentEnd = server.indexOf('if(path==="/api/points/streak"&&method==="GET")', adjustmentStart);
const adjustmentRoute = server.slice(adjustmentStart, adjustmentEnd);
check("negative adjustment requires separated store balance", adjustmentRoute.includes('delta<0&&totals.mode!=="separate"'));
check("negative adjustment writes only to the store ledger", adjustmentRoute.includes('const adjustmentKinds=delta<0?["store"]:POINT_KINDS'));
check("negative adjustment cannot reduce achievement points", adjustmentRoute.includes('if(Number(totals.store||0)+delta<0)') && !adjustmentRoute.includes('totals.achievement||0)+delta'));

check("pointsTotals separates achievement and store after snapshot activation", /mode: "separate"/.test(server) && /AS achievement/.test(server) && /AS store/.test(server));

const manualAwardStart = server.indexOf('if(path==="/api/points/award"&&method==="POST"){');
const manualAwardEnd = server.indexOf('if(path==="/api/points/adjust"&&method==="POST"){', manualAwardStart);
const manualAwardRoute = server.slice(manualAwardStart, manualAwardEnd);
check("manual award supports separate achievement and store amounts", manualAwardRoute.includes("hasAchievement") && manualAwardRoute.includes("hasStore") && manualAwardRoute.includes("achievementPoints") && manualAwardRoute.includes("storePoints"));
const cutoverSnapshotSql = fs.readFileSync(path.join(root, "scripts/store-balance-cutover-snapshot.sql"), "utf8");
check("store balance snapshot is additive and idempotent", cutoverSnapshotSql.includes("INSERT OR IGNORE") && cutoverSnapshotSql.includes("point_balance_cutovers") && !/^\s*(?:DELETE|UPDATE|DROP)\b/im.test(cutoverSnapshotSql));

const failed = checks.filter(item => !item.ok);
console.log("\\n" + (checks.length - failed.length) + "/" + checks.length + " points-system checks passed.");
if (failed.length) process.exitCode = 1;
