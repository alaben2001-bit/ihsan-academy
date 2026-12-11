import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "site/app.js"), "utf8");
const css = fs.readFileSync(path.join(root, "site/style.css"), "utf8");
const server = fs.readFileSync(path.join(root, "src/index.js"), "utf8");
const checks = [];
function check(name, condition) {
  checks.push({ name, ok: Boolean(condition) });
  console.log((condition ? "PASS " : "FAIL ") + name);
}
const studentPageStart = app.indexOf("async function cardPage(v)");
const studentPageEnd = app.indexOf("function staffStudentPassMarkup", studentPageStart);
const studentPage = app.slice(studentPageStart, studentPageEnd);
const staffStart = app.indexOf("function staffStudentPassMarkup");
const staffEnd = app.indexOf("function quranEightMonthMarkup", staffStart);
const staffPage = staffEnd > staffStart ? app.slice(staffStart, staffEnd) : "";

check("student card prints one smart QR backed by the login token", /class="pass-qr"[^]*?qrSvg\(links\.login,144\)/.test(studentPage) && /رمز QR الذكي/.test(studentPage));
check("student card has no balance, store balance, or level badge", !/passBalances|الرصيد الحالي|رصيد المتجر|نقاط الإنجاز|pass-level/.test(studentPage));
check("student card print no longer appends a separate QR sheet", !/cardQrSheet\(links/.test(studentPage));
check("golden decorative chip remains in student card", /class="pass-chip"/.test(studentPage));
check("staff cards use the same preserved student-pass design", /class="student-pass student-pass-print"/.test(staffPage));
check("secondary Sheikh QR tools are absent while server-side scan authorization remains", !/data-card-qr-tools|data-card-qr-panel|QR الملف الشخصي|QR إضافة النقاط/.test(staffPage) && server.includes("canAccessStudentCard(env,scanner,student)") && server.includes('resolvedKind==="add_points"'));
check("bulk-printed student card uses only the add-points QR", /const qr=qrSvg\(row\.links\?\.add_points\|\|""\,180\)/.test(staffPage) && /رمز إضافة النقاط/.test(staffPage));
check("printed card contains no balance and no level-one label", !/pass-grid|الرصيد الحالي|رصيد المتجر|نقاط الإنجاز|بطاقة مستوى 1/.test(staffPage));
check("printed card and staff preview expose only the approved add-points QR", /const qr=qrSvg\(row\.links\?\.add_points/.test(staffPage) && !/QR الملف الشخصي|QR إضافة النقاط|data-card-qr-tools/.test(staffPage));
check("individual print action exists", /data-card-print-one/.test(staffPage));
check("all permitted groups option exists", /__all_managed_groups__/.test(staffPage));
check("group and all-scope printing use the existing authorized bulk endpoint", /api\("\/student-cards\/bulk"/.test(staffPage));
check("all-scope printing follows every paginated batch", /while\(true\)[^]*?data\.has_more[^]*?data\.next_offset/.test(staffPage));
check("existing bulk endpoint paginates with bounded limits and offset", /LIMIT \? OFFSET \?/.test(server) && /Math\.min\(200/.test(server));
check("bulk card API still supplies authoritative totals without printing balances on the card", /pointsTotals\(env,row\.id\)/.test(server) && /return \{student,card:cardPublic/.test(server) && !/pass-grid|الرصيد الحالي|رصيد المتجر|نقاط الإنجاز/.test(staffPage));
check("bulk print is split into explicit sheets of ten cards with page numbering", /CARDS_PER_PAGE=10/.test(staffPage) && /cards-print-page-number/.test(staffPage));
check("each 20 × 30 cm sheet actually renders ten cards", /datasets\.slice\(offset,offset\+CARDS_PER_PAGE\)/.test(staffPage));
check("page count is derived from the same ten-card batch size", /Math\.ceil\(datasets\.length\/CARDS_PER_PAGE\)/.test(staffPage));
check("20 × 30 cm sheet boundaries force page breaks in the isolated print document", app.includes('body[data-print="cards"] #cards-print-root .cards-print-page') && app.includes("break-after:page!important;page-break-after:always!important"));
check("physical card dimensions are defined as 95 × 58 mm", /width:95mm!important;height:58mm!important/.test(css));
check("QR has a dedicated print-safe white surface and crisp SVG", /\.pass-qr svg\{display:block;width:100%;height:100%;shape-rendering:crispEdges\}/.test(css));
check("bulk print hides controls and keeps complete cards", /body\[data-print="cards"\] \.student-card-print-actions\{display:none!important\}/.test(css));
check("individual print isolates the selected card through the print document", /printCardsIsolated\("cards",cardsPrintSections\(host,btn\.dataset\.cardPrintOne\)\)/.test(staffPage) && /function cardsPrintSections/.test(app));
check("student card still retains its original gold-chip styling", /\.pass-chip\{[^}]*linear-gradient\(135deg,#f3d79b,#b98b3c\)/s.test(css));
check("smart-card chip has six metallic contact pads and engraved contact frame", /grid-template-columns:repeat\(3,1fr\)/.test(css) && /grid-template-rows:repeat\(2,1fr\)/.test(css) && /pass-chip:before/.test(css));
check("student card uses the emerald luxury finish", /V77 — premium emerald PVC pass/.test(css) && /linear-gradient\(132deg,#073b30 0%,#052b25 48%,#031b19 100%\)/.test(css));
check("QR tokens have no automatic expiry", /const cardActive = token => Boolean\(token\) && !token\.revoked_at/.test(server));
check("new QR tokens persist with a null expiry", /expires_at: null, revoked_at: null/.test(server));
check("legacy QR expiry is cleared without rotating the secret", server.includes("ترقية آمنة للبطاقات القديمة") && server.includes("expires_at: null"));
check("revoked QR tokens are not automatically reissued", /if \(token\.revoked_at\) continue/.test(server));
check("printed QR links use the canonical production origin", server.includes('CARD_CANONICAL_ORIGIN = "https://a-ihsan.pages.dev"') && server.includes("const base = CARD_CANONICAL_ORIGIN"));
check("student card does not print an automatic expiry date", !/صالحة حتى/.test(app));

check("bulk print is an isolated document that contains only the cards", app.includes('function buildCardsPrintDoc') && app.includes('<main id="cards-print-root">') && app.includes('body[data-print="cards"]>#cards-print-root{display:block}'));
check("bulk print forces the actual PDF sheet to 20 × 30 cm", app.includes("@page{size:200mm 300mm;margin:0}@page cards-20x30{size:200mm 300mm;margin:0}"));
check("bulk print preserves a full five-row 2×5 sheet of 95 × 58 mm cards on a 20 × 30 cm page", app.includes("grid-template-rows:repeat(5,58mm)!important") && app.includes("height:290mm!important") && app.includes("height:300mm!important") && app.includes("@page cards-20x30{size:200mm 300mm;margin:0}"));
check("final isolating print rules use five rows of 58 mm cards", /body\[data-print="cards"\] #cards-print-root \.cards-sheet-grid[^]*?grid-template-rows:repeat\(5,58mm\)!important/.test(app));
check("bulk print offers Save as PDF from the browser print dialog", /حفظ PDF \/ طباعة النطاق/.test(app) && /حفظ بصيغة PDF/.test(app));
check("bulk print prevents page splitting inside a sheet or card", css.includes("break-inside:avoid!important") && css.includes("page-break-inside:avoid!important"));


check("staff card uses academy emblem instead of a letter mark", staffPage.includes('class="pass-brand-logo" src="/icon.svg"') && !staffPage.includes("pass-brand-mark"));
check("staff card keeps neutral بطاقة طالب title", staffPage.includes("بطاقة طالب") && !staffPage.includes("بطاقة مستوى 1"));
check("staff card removes هوية الطالب label", !staffPage.includes("هوية الطالب"));
check("staff card footer prints the group without a school dependency", !staffPage.includes("pass-school-name") && staffPage.includes("student.group_name"));
check("bulk API returns official school name", server.includes('const school=group.school_id?await env.DB.prepare("SELECT name FROM quran_schools WHERE id=?")') && server.includes("school_name:schoolName"));
check("bulk layout uses a 20 × 30 cm sheet with 5 mm safe margins", app.includes("padding:5mm!important") && app.includes("width:200mm!important;height:300mm!important"));
check("bulk grid reserves five complete rows of 95 × 58 mm cards", app.includes("grid-template-rows:repeat(5,58mm)!important") && app.includes("width:190mm!important;height:290mm!important"));

check("duplicate card records are resolved deterministically without deletion", server.includes("const chosen = entries.find(item => item.canonical) || entries[0]") && server.includes("duplicate: entries.length > 1"));
check("one failing card cannot abort the rest of the bulk response", server.includes("Ihsan student card bulk item failed") && /return \{student,card:null/.test(server) && /failed\+\+/.test(server));
check("client isolates group failures and de-duplicates cards across groups", /loadErrors\.push\(group\.name/.test(staffPage) && /seen\.has\(id\)/.test(staffPage));
check("client never drops a card because a later group failed", /if\(!datasets\.length&&loadErrors\.length\)throw/.test(staffPage));

check("exact 20×30 cm sheet fits ten 95×58 mm cards with 5 mm margins", app.includes("@page cards-20x30{size:200mm 300mm;margin:0}") && app.includes("width:200mm!important;height:300mm!important") && app.includes("padding:5mm!important") && app.includes("width:190mm!important;height:290mm!important") && css.includes("grid-template-columns:repeat(2,95mm)!important") && css.includes("grid-template-rows:repeat(5,58mm)!important") && css.includes("gap:0!important"));
const failed = checks.filter(item => !item.ok);
console.log("\n" + (checks.length - failed.length) + "/" + checks.length + " source-layout checks passed.");
if (failed.length) process.exitCode = 1;
