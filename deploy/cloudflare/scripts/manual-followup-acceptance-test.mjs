import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const app=fs.readFileSync(path.join(root,"site/app.js"),"utf8");
const server=fs.readFileSync(path.join(root,"src/index.js"),"utf8");
const css=fs.readFileSync(path.join(root,"site/style.css"),"utf8");

function check(name,fn){
  try{fn();console.log("PASS "+name)}
  catch(error){console.error("FAIL "+name+": "+error.message);throw error}
}

const countStart=server.indexOf("function quranTextAthmanCount(text) {");
assert.ok(countStart>=0,"server athman counter exists");
const countEnd=server.indexOf("\n}",countStart)+2;
assert.ok(countEnd>countStart,"server athman counter can be extracted");
const countSource=server.slice(countStart,countEnd).replace("function quranTextAthmanCount(text)","globalThis.quranTextAthmanCount = function quranTextAthmanCount(text)");
const sandbox={};vm.runInNewContext(countSource,sandbox);

check("zero, one and multiple eighths are parsed without defaulting zero to one",()=>{
  assert.equal(sandbox.quranTextAthmanCount("0 أثمان"),0);
  assert.equal(sandbox.quranTextAthmanCount("1 ثمن"),1);
  assert.equal(sandbox.quranTextAthmanCount("3 أثمان"),3);
  assert.equal(sandbox.quranTextAthmanCount("حفظ الثمن 15"),1);
});
check("numbered historical hifz ranges remain readable",()=>{
  assert.equal(sandbox.quranTextAthmanCount("الأثمان من رقم 10 إلى 12"),3);
});
check("manual follow-up opens the original group roster first",()=>{
  assert.match(app,/const mode=\["individual","scan"\]\.includes\(safeStore\.getSession\("ihsan_effort_mode"\)\)\?safeStore\.getSession\("ihsan_effort_mode"\):"group"/);
  assert.match(app,/ط1 · قائمة الفوج الأصلية/);
  assert.match(app,/async function effortGroupPage\(v,groups\)/);
});
check("the group roster defaults attendance to present and ethics to 50",()=>{
  assert.match(app,/const attendance=byAttendance\[st\.id\]\?\.status\|\|"present"/);
  assert.match(app,/const ethical=savedEthics!=="missed"/);
  assert.match(app,/data-effort-ethics=/);
  assert.match(app,/✓ متخلق · 50/);
  assert.match(app,/× الأخلاق · 0/);
});
check("attendance can be bulk-set to all present or all absent",()=>{
  assert.match(app,/id="effort-all-present"/);
  assert.match(app,/id="effort-all-absent"/);
  assert.match(app,/data-effort-attendance/);
});
check("the hifz counter changes by one thumn per press and keeps existing records editable",()=>{
  assert.match(app,/data-hifz-step="1"/);
  assert.match(app,/data-hifz-step="-1"/);
  assert.match(app,/next\?next\+" أثمان":\(oldId\?"0 أثمان":""\)/);
  assert.match(app,/data-effort-memorized/);
  assert.match(app,/data-effort-mem-quality/);
});
check("group Quran progress is loaded in one authorized roster request",()=>{
  assert.match(app,/api\("\/quran\/progress\?group_id="/);
  assert.match(server,/const groupId=clean\(url\.searchParams\.get\("group_id"\),80\);[\s\S]{0,500}records\(env,"quran_progress"," AND group_id=\?"\s*,\[groupId\]\)/);
});
check("each saved group submission carries a stable request id for offline retries",()=>{
  assert.match(app,/request_id:eduNewRequestId\(\)/);
  assert.match(server,/const requestId=\(clean\(b\.request_id,80\)/);
  assert.match(server,/ethics-session-adjust:"\+date\+":"\+studentId\+":"\+requestId/);
});
check("ethics is persisted as a per-session task with 50 points in each ledger",()=>{
  assert.match(server,/const effortCategories=\[[^\]]*"ethics"\]/);
  assert.match(server,/const desired=status==="done"\?50:0/);
  assert.match(server,/event_type:"ethics_session"/);
  assert.match(server,/source_collection='effort_logs'/);
  assert.match(server,/category!=="ethics"&&status==="done"/);
});
check("changing ethics to X reverses points and restoring it re-awards only the difference",()=>{
  assert.match(server,/const delta=desired-current/);
  assert.match(server,/delta>0\?"استحقاق الأخلاق في الحصة":"تصحيح استحقاق الأخلاق في الحصة"/);
  assert.match(server,/INSERT OR IGNORE INTO point_events/);
});
check("hifz count changes reconcile the existing Quran point ledger",()=>{
  assert.match(server,/quran-progress-adjust:"\+row\.id\+":"\+row\.updated_at/);
  assert.match(server,/const targetPoints=quranProgressPoints\("hifz",row\.memorized,row\.quality\|\|"ordinary"\)/);
  assert.match(server,/const delta=targetPoints-ledgerByKind\.get\(kind\)/);
});
check("offline follow-up still uses the sync-aware save helper",()=>{
  assert.match(app,/saveFollowUpOp\("\/effort","POST"/);
  assert.match(app,/saveFollowUpOp\("\/quran\/progress"/);
  assert.match(app,/saveFollowUpOp\("\/attendance","POST"/);
});
check("all quick roster controls have responsive styling",()=>{
  for(const selector of [".effort-roster-quick",".effort-hifz-stepper",".effort-ethics-toggle",".effort-save-bar"]){
    assert.ok(css.includes(selector),selector+" styling exists");
  }
  assert.match(css,/@media\(max-width:640px\)/);
});
check("the individual and manual QR methods remain intact",()=>{
  assert.match(app,/async function effortIndividualPage\(v,groups\)/);
  assert.match(app,/data-effort-mode="scan"/);
  assert.match(app,/المسح وحده لا يضيف نقاطًا/);
});

console.log("Manual follow-up acceptance checks passed.");
