#!/usr/bin/env node
/*
 * cards-pdf-export.cjs — يتحقق من تخطيط الطباعة الفعلي: 10 بطاقات في صفحة 20×30 سم
 * عمودية 2×5، ويصدر لكل عدد بطاقات: ملف PDF حقيقيًا وصورة معاينة لكل صفحة.
 *
 * التشغيل:
 *   cd deploy/cloudflare
 *   npm run prepare:assets
 *   NODE_PATH=/usr/local/lib/nodejs/node-v22.23.2-linux-arm64/lib/node_modules \
 *   PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
 *   CHROME_PATH=/opt/ms-playwright/chromium-1212/chrome-linux/chrome \
 *   node scripts/cards-pdf-export.cjs --counts 1,5,8,9,10,16,17 --out artifacts/cards-preview
 */
const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

const deployDir = path.resolve(__dirname, "..");
const publicDir = path.join(deployDir, "public");

function arg(name, fallback = "") {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const outDir = path.resolve(deployDir, arg("--out", path.join("artifacts", "cards-preview")));
const counts = (arg("--counts", "17") || "17")
  .split(",")
  .map((value) => Math.max(1, Math.floor(Number(value) || 0)))
  .filter(Boolean);
const CARDS_PER_PAGE = 10;
const expectedPages = (count) => Math.ceil(count / CARDS_PER_PAGE);

let currentCount = counts[0];
let currentGroupId = "sample-group";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon"
};

function serveStatic(root) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://localhost");
        let file = path.join(root, decodeURIComponent(url.pathname));
        if (!file.startsWith(root)) throw new Error("outside root");
        if (url.pathname === "/") file = path.join(root, "index.html");
        const stat = await fsp.stat(file).catch(() => null);
        if (!stat || !stat.isFile()) {
          res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
          res.end("not found");
          return;
        }
        res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
        fs.createReadStream(file).pipe(res);
      } catch {
        res.writeHead(500);
        res.end("error");
      }
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function group() {
  return { id: currentGroupId, name: "فوج العينة", teacher_id: null, school_id: "sample-school", active: 1 };
}

function cardFor(index) {
  const id = `sample-${currentCount}-${index + 1}`;
  return {
    student: {
      id,
      name: `طالب عينة ${String(index + 1).padStart(2, "0")}`,
      group_id: currentGroupId,
      group_name: group().name,
      school_name: "مدرسة العينة — بيانات اختبار"
    },
    card: { id, student_id: id, active: 1 },
    links: {
      add_points: `https://a-ihsan.pages.dev/#add-points-${encodeURIComponent(id)}`,
      profile: `https://a-ihsan.pages.dev/#profile-${encodeURIComponent(id)}`,
      login: `https://a-ihsan.pages.dev/#login-${encodeURIComponent(id)}`
    },
    totals: { achievement: 0, store: 0 }
  };
}

async function main() {
  if (!fs.existsSync(path.join(publicDir, "index.html"))) {
    throw new Error("public/ غير جاهز؛ شغّل npm run prepare:assets أولًا");
  }
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (error) {
    throw new Error("لم يُعثر على playwright. اضبط NODE_PATH لمجلد node_modules الذي يضم playwright. التفاصيل: " + error.message);
  }

  console.log("[cards-pdf] Starting local preview server");
  const { server, port } = await serveStatic(publicDir);
  console.log("[cards-pdf] Launching Chromium");
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--font-render-hinting=none"]
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 1100 },
    locale: "ar",
    deviceScaleFactor: 1
  });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("ihsan_identity", "ruby-night");
      sessionStorage.setItem("ihsan_last_mode", "school");
      sessionStorage.setItem("ihsan_last_tab", "cards");
    } catch {}
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error("[pageerror]", error.message));

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const json = (body, status = 200) =>
      route.fulfill({ status, contentType: "application/json; charset=utf-8", body: JSON.stringify(body) });

    if (pathname === "/api/setup/status") return json({ needs_admin: false, setup_enabled: false });
    if (pathname === "/api/me")
      return json({
        id: "sample-admin",
        name: "مدير العينة",
        role: "admin",
        school_ids: ["sample-school"],
        group_ids: [currentGroupId],
        student_id: null
      });
    if (pathname === "/api/groups") return json([group()]);
    if (pathname === "/api/students") return json([]);
    if (pathname === "/api/teachers") return json([]);
    if (pathname === "/api/admin/staff") return json([]);
    if (pathname === "/api/public/quran-schools") return json([{ id: "sample-school", name: "مدرسة العينة" }]);
    if (pathname === "/api/notifications") return json([]);
    if (pathname === "/api/student-cards/bulk") {
      let body = {};
      try {
        body = JSON.parse(request.postData() || "{}");
      } catch {}
      const offset = Math.max(0, Number(body.offset) || 0);
      const limit = Math.max(1, Math.min(200, Number(body.limit) || 200));
      const all = Array.from({ length: currentCount }, (_, i) => cardFor(i));
      const cards = all.slice(offset, offset + limit);
      return json({
        group: group(),
        count: cards.length,
        cards,
        next_offset: offset + cards.length < all.length ? offset + cards.length : null,
        has_more: offset + cards.length < all.length
      });
    }
    return json(request.method() === "GET" ? [] : { ok: true });
  });

  console.log("[cards-pdf] Opening academy preview");
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
  console.log("[cards-pdf] Waiting for cards controls");
  await page.waitForSelector("#cards-group", { timeout: 20000 });

  await fsp.mkdir(outDir, { recursive: true });
  const results = [];

  for (const count of counts) {
    console.log(`[cards-pdf] Rendering boundary sample: ${count} cards`);
    currentCount = count;
    await page.evaluate(() => {
      const select = document.querySelector("#cards-group");
      const all = [...select.options].find((o) => o.value === "__all_managed_groups__");
      if (all) {
        select.value = all.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await page.waitForFunction(
      (n) => (document.querySelector("#cards-count")?.textContent || "").startsWith(String(n) + " بطاقة"),
      count,
      { timeout: 20000 }
    );
    await page.waitForFunction(() => !document.querySelector("#cards-sheet .loading"), null, { timeout: 20000 });

    const printHtml = await page.evaluate(() => window.__ihsanCardsPrintDoc("cards", ""));
    if (!printHtml) throw new Error(`تعذر بناء مستند الطباعة للعدد ${count}`);

    const printPage = await context.newPage();
    // PDF rendering must not wait forever for third-party font/CDN requests.
    // All academy styles and assets are served locally by the preview server.
    await printPage.route("**/*", (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.hostname === "127.0.0.1" || requestUrl.hostname === "localhost") {
        return route.continue();
      }
      return route.abort();
    });
    await printPage.setContent(
      printHtml.replace("<head>", `<head><base href="http://127.0.0.1:${port}/">`),
      { waitUntil: "domcontentloaded", timeout: 30000 }
    );
    await Promise.race([
      printPage.evaluate(() => (document.fonts ? document.fonts.ready : null)),
      new Promise((resolve) => setTimeout(resolve, 5000))
    ]);
    await printPage.emulateMedia({ media: "print" });

    const pageCount = await printPage.locator(".cards-print-page").count();
    const cardCount = await printPage.locator(".student-card-print-item").count();
    const perPage = await printPage.evaluate(() =>
      [...document.querySelectorAll(".cards-print-page")].map((p) => p.querySelectorAll(".student-card-print-item").length)
    );
    const lastRowCentered = await printPage.evaluate(() => [...document.querySelectorAll(".cards-print-page")].map((p) => {
      const grid = p.querySelector(".cards-sheet-grid");
      const cards = [...p.querySelectorAll(".student-card-print-item")];
      if (!grid || !cards.length || cards.length % 2 === 0) return true;
      const gridBox = grid.getBoundingClientRect(), cardBox = cards[cards.length - 1].getBoundingClientRect();
      return Math.abs((gridBox.left + gridBox.right) / 2 - (cardBox.left + cardBox.right) / 2) <= 2;
    }));
    const pageBackgrounds = await printPage.evaluate(() => [...document.querySelectorAll(".cards-print-page")].map(p => getComputedStyle(p).backgroundColor));
    const pageNumbers = await printPage.locator(".cards-print-page-number").count();
    const controls = await printPage.locator(".student-card-print-actions").count();
    const itemIds = await printPage.evaluate(() =>
      [...document.querySelectorAll(".student-card-print-item")].map((n) => n.dataset.cardItem)
    );
    const wanted = expectedPages(count);
    if (pageCount !== wanted) throw new Error(`${count} بطاقة: عدد الصفحات ${pageCount} والمتوقع ${wanted}`);
    if (cardCount !== count) throw new Error(`${count} بطاقة: ظهر ${cardCount} فقط`);
    if (new Set(itemIds).size !== itemIds.length) throw new Error(`${count} بطاقة: تكررت بطاقة واحدة أكثر من مرة`);
    if (perPage.some((n, i) => (i < perPage.length - 1 ? n !== CARDS_PER_PAGE : n !== count - CARDS_PER_PAGE * i)))
      throw new Error(`${count} بطاقة: توزيع الصفحات غير مكتمل (${perPage.join("+")})`);
    if (perPage.some((n) => n > CARDS_PER_PAGE)) throw new Error(`${count} بطاقة: صفحة تجاوزت ${CARDS_PER_PAGE}`);
    if (lastRowCentered.some((centered) => !centered)) throw new Error(`${count} بطاقة: البطاقة المنفردة في الصف الأخير ليست في المنتصف`);
    if (pageBackgrounds.some((color) => color !== "rgb(255, 255, 255)")) throw new Error(`${count} بطاقة: خلفية صفحة الطباعة ليست بيضاء (${pageBackgrounds.join(", ")})`);
    if (pageNumbers || controls) throw new Error(`${count} بطاقة: عناصر تحكم أو ترقيم ظهرت في الطباعة`);

    const countDir = path.join(outDir, `count-${String(count).padStart(2, "0")}`);
    await fsp.mkdir(countDir, { recursive: true });
    const images = [];
    for (let i = 0; i < pageCount; i++) {
      const file = path.join(countDir, `page-${String(i + 1).padStart(2, "0")}.png`);
      await printPage.locator(".cards-print-page").nth(i).screenshot({ path: file });
      images.push(path.relative(outDir, file));
    }
    const pdfPath = path.join(countDir, "cards.pdf");
    await printPage.pdf({
      path: pdfPath,
      width: "200mm",
      height: "300mm",
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" }
    });
    await printPage.close();
    const pdfBuffer = await fsp.readFile(pdfPath);
    const pdfText = pdfBuffer.toString("latin1");
    const pdfPages = Number((pdfText.match(/\/Type\s*\/Pages[\s\S]{0,400}?\/Count\s+(\d+)/) || [])[1] || 0);
    if (pdfPages !== pageCount) throw new Error(`${count} بطاقة: PDF فيه ${pdfPages} صفحة والمتوقع ${pageCount}`);
    const mediaBox = pdfText.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
    const pageWidthPt = Number(mediaBox?.[1] || 0), pageHeightPt = Number(mediaBox?.[2] || 0);
    const expectedWidthPt = 200 * 72 / 25.4, expectedHeightPt = 300 * 72 / 25.4;
    if (!mediaBox || Math.abs(pageWidthPt - expectedWidthPt) > 1 || Math.abs(pageHeightPt - expectedHeightPt) > 1)
      throw new Error(`${count} بطاقة: مقاس PDF الفعلي ${pageWidthPt.toFixed(2)}×${pageHeightPt.toFixed(2)} نقطة، والمتوقع 20×30 سم`);

    results.push({ count, pages: pageCount, pdf_pages: pdfPages, cards: cardCount, per_page: perPage, pdf: path.relative(outDir, pdfPath), images });
    console.log(`PASS ${count} بطاقة → ${pageCount} صفحة، ${perPage.join("+")} بطاقة`);
  }

  const previewHtml = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>معاينة طباعة البطاقات</title>
<style>
body{margin:0;padding:24px;background:#0f0b0d;color:#f7ecee;font-family:"IBM Plex Sans Arabic",Tahoma,Arial,sans-serif}
h1{font-size:22px;margin:0 0 6px}p{color:#c9b9bd;margin:0 0 18px;font-size:14px;line-height:1.8}
.count{margin:0 0 30px;padding:12px;border:1px solid rgba(232,196,119,.25);border-radius:12px;background:#171014}
.count h2{font-size:16px;color:#e8c477;margin:0 0 10px}
.page{margin:0 0 14px}.page h3{font-size:12px;color:#c9b9bd;margin:0 0 6px;font-weight:500}
.page img{display:block;width:100%;height:auto;border-radius:6px;background:#fff}
</style></head><body>
<h1>معاينة طباعة بطاقات الطلاب — 10 بطاقات في ورقة 20 × 30 سم</h1>
<p>عينة اختبار محلية فقط، وليست بيانات طلاب حقيقيين. كل عدد له ملف PDF مستقل.</p>
${results
  .map(
    (r) => `<section class="count"><h2>${r.count} بطاقة → ${r.pages} صفحة · <a style="color:#e8c477" href="./${r.pdf}">ملف PDF</a></h2>${r.images
      .map((img, i) => `<div class="page"><h3>صفحة ${i + 1} من ${r.pages}</h3><img src="./${img}" alt="صفحة ${i + 1}"></div>`)
      .join("")}</section>`
  )
  .join("\n")}
</body></html>`;
  await fsp.writeFile(path.join(outDir, "index.html"), previewHtml, "utf8");
  const summary = {
    generated_at: new Date().toISOString(),
    cards_per_page: CARDS_PER_PAGE,
    page_size_mm: { width: 200, height: 300 },
    counts: results,
    preview: path.relative(deployDir, path.join(outDir, "index.html"))
  };
  await fsp.writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2), "utf8");

  await browser.close();
  server.close();
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error("FAILED:", error && error.stack ? error.stack : error);
  // لا تترك خادم المعاينة المحلي مفتوحًا عند فشل Playwright؛ وإلا يبقى
  // GitHub Actions عالقًا رغم ظهور الخطأ. أنهِ العملية بعد طباعة السبب.
  process.exit(1);
});
