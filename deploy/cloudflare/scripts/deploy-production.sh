#!/usr/bin/env bash
# أكاديمية الإحسان — نشر إنتاجي محمي (خطوة واحدة).
# يتطلب: CLOUDFLARE_API_TOKEN (Workers Scripts Edit + D1 Edit) في البيئة.
# اختياري: IHSAN_GITHUB_TOKEN لدفع الفرع الحالي إلى GitHub.
# الترتيب الصارم: فحص نظافة الشجرة -> npm run check -> نسخة D1 احتياطية -> هجرات -> نشر -> تحقق.
set -eu
REPO=${IHSAN_REPO:-/root/workspace/ihsan-academy}
CF=$REPO/deploy/cloudflare
cd "$CF"

echo "=== [0/6] حراسة النظافة: أي تعديل غير مُرحّل في site/src/migrations يوقف كل شيء ==="
DIRTY=$(git -C "$REPO" status --porcelain -- deploy/cloudflare/site deploy/cloudflare/src deploy/cloudflare/migrations deploy/cloudflare/scripts/seed-store-catalog.sql)
if [ -n "$DIRTY" ]; then echo "ABORT: توجد تعديلات غير مُرحّلة:"; echo "$DIRTY"; exit 3; fi
echo "clean OK"

echo "=== [1/6] npm run check ==="
npm run check

echo "=== [2/6] هوية Cloudflare ==="
npx wrangler whoami

echo "=== [3/6] نسخة D1 الاحتياطية (قبل أي هجرة) ==="
mkdir -p "$CF/backups"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$CF/backups/pre-migration-$STAMP.sql"
npx wrangler d1 export ihsan-academy-students --remote --output "$BACKUP"
test -s "$BACKUP"
echo "backup: $BACKUP ($(du -h "$BACKUP" | cut -f1))"

echo "=== [4/6] الهجرات المعلّقة ثم تطبيقها ==="
npx wrangler d1 migrations list ihsan-academy-students --remote || true
npx wrangler d1 migrations apply ihsan-academy-students --remote

echo "=== [5/6] صور المتجر والكتالوج بعد الهجرة ==="
npx wrangler d1 execute ihsan-academy-students --remote --command "SELECT id,name,image_url,active FROM store_items ORDER BY sort_order" || true

echo "=== [6/6] بناء assets + نشر ==="
npm run deploy

echo "=== تحقق: صورة متجر + صحة التطبيق ==="
curl -sI --max-time 20 https://a-ihsan.pages.dev/store-images/pitch-hasi.jpg | head -3 || echo "WARN: a-ihsan.pages.dev image check failed (may be workers.dev-only deployment)"
curl -s --max-time 20 https://a-ihsan.pages.dev/api/health | head -c 300 || true
echo
echo "PRODUCTION DEPLOY DONE. Backup: $BACKUP"

if [ -n "${IHSAN_GITHUB_TOKEN:-}" ]; then
  echo "=== دفع الفرع إلى GitHub ==="
  BRANCH=$(git -C "$REPO" branch --show-current)
  git -C "$REPO" push "https://x-access-token:${IHSAN_GITHUB_TOKEN}@github.com/alaben2001-bit/ihsan-academy.git" "$BRANCH" || echo "WARN: push failed"
fi
