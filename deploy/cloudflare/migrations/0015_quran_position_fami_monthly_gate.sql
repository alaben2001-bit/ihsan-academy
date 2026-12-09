-- 0015: الموضع المرقّم (أول ثمن)، ورد فمي بشوق، وبوابة الاختبار الشهري.
-- لا يحذف هذا الترحيل أي سجل، ولا يعيد احتساب أي رصيد سابق.
-- تُطبَّق الأعمدة والجدول أيضًا عبر ensureQuranSchema وقت التشغيل؛ هذا الملف هو
-- المصدر الرسمي، والتطبيق المسبق في الإنتاج يحتاج نسخة احتياطية وموافقة صريحة.

ALTER TABLE quran_paths ADD COLUMN ward_type TEXT NOT NULL DEFAULT 'ahzab' CHECK (ward_type IN ('ahzab','fami_bishawq'));
ALTER TABLE quran_paths ADD COLUMN hifz_start_thamn INTEGER NOT NULL DEFAULT 1 CHECK (hifz_start_thamn >= 1 AND hifz_start_thamn <= 480);

CREATE TABLE IF NOT EXISTS quran_monthly_tests (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  kind TEXT NOT NULL CHECK (kind IN ('hifz','thabit','ward')),
  status TEXT NOT NULL CHECK (status IN ('pass','fail')),
  grade_percent INTEGER NOT NULL CHECK (grade_percent >= 0 AND grade_percent <= 100),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0 AND points <= 30),
  note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(student_id, month, kind)
);
CREATE INDEX IF NOT EXISTS idx_quran_monthly_tests_student ON quran_monthly_tests(student_id, month, kind);
