-- 0014: جودة الحفظ في سجل القرآن، وتصحيح قيم النقاط المنشورة.
-- لا يحذف هذا الترحيل أي سجل، ولا يعيد احتساب أي رصيد سابق.
-- إضافة العمود تُطبَّق أيضًا عبر ensureQuranSchema وقت التشغيل؛ هذا الملف هو
-- المصدر الرسمي، والتطبيق المسبق في الإنتاج يحتاج نسخة احتياطية وموافقة صريحة.

ALTER TABLE quran_daily ADD COLUMN quality TEXT NOT NULL DEFAULT '';

-- القيم المنشورة في قواعد الإحسان: 30 بلا أخطاء، 25 بالتجويد، بدلًا من 20.
-- الشرط يحمي أي تعديل اعتمده الشيخ: لا يُغيّر إلا القيمة الافتراضية القديمة.
UPDATE point_rules
SET achievement_points = 30, store_points = 30, max_per_day = 1,
    description = 'ثلاثون نقطة بدل نقاط الحفظ الأساسية (20) عند حفظ الثمن بلا أخطاء.'
WHERE event_type = 'hifz_no_errors' AND achievement_points = 20;

UPDATE point_rules
SET achievement_points = 25, store_points = 25, max_per_day = 1,
    description = 'خمس وعشرون نقطة بدل نقاط الحفظ الأساسية (20) عند حفظ الثمن بالتجويد.'
WHERE event_type = 'hifz_tajweed' AND achievement_points = 20;

UPDATE point_rules
SET name = 'قراءة حزب', description = 'عشر نقاط لكل حزب مقروء.',
    achievement_points = 10, store_points = 10, max_per_day = 4, auto_award = 1, active = 1
WHERE event_type = 'quran_reading' AND achievement_points = 5;

-- الحضور اليومي ليس في جدول قواعد الإحسان المنشور؛ خمس نقاط يومية متوازنة
-- بدل الثلاثين القديمة التي كانت تساوي صلاة الفجر.
UPDATE point_rules
SET achievement_points = 5, store_points = 2, max_per_day = 1
WHERE event_type = 'attendance_present' AND achievement_points = 30;

-- اعتماد الشيخ لجلسات سرد الرفيق: الجلسات السابقة تبقى معتمدة تاريخيًا.
ALTER TABLE quran_pair_sessions ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending','approved','rejected'));
ALTER TABLE quran_pair_sessions ADD COLUMN approval_note TEXT NOT NULL DEFAULT '';
ALTER TABLE quran_pair_sessions ADD COLUMN reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE quran_pair_sessions ADD COLUMN reviewed_at TEXT;

INSERT OR IGNORE INTO point_rules (id,event_type,name,description,achievement_points,store_points,max_per_day,auto_award,active,sort_order) VALUES
  ('rule-friday-sard','friday_sard','سرد الجمعة','ثلاثون نقطة للسرد بلا أخطاء وعشرون بأخطاء يسيرة، تضاف خمس عند الإتمام في الزمن القياسي، ولا تُمنح إلا باعتماد الشيخ.',30,30,1,1,1,22),
  ('rule-station-approved','station_approved','محطة الشيخ','خمسون نقطة مرة واحدة عند اعتماد محطة 15/30/45/60 حزبًا.',50,50,NULL,1,1,23),
  ('rule-monthly-quran-test','monthly_quran_test','اختبار قرآني شهري','عشرون نقطة عند النجاح وثلاثون عند الامتياز (90% فأكثر) لكل اختبار شهري: حفظ وتثبيت وورد، مرة واحدة شهريًا لكل نوع باعتماد الشيخ.',20,20,NULL,1,1,24);
