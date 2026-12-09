-- 0017: التمييز بين «مخفية» و«قادمة قريباً» في متجر المكافآت.
-- active=0,teaser=0  => مخفية كليًا عن الطلاب (سلوك الإنتاج الأصلي).
-- active=0,teaser=1  => تظهر للطلاب بشارة «قادمة قريباً — لاحقاً» دون إمكانية استبدال.
-- الاستبدال يبقى مشروطًا بـ active=1 في /api/store/redeem كما هو.
-- آمن للإنتاج: عمود إضافي بقيمة افتراضية 0، وتحديث محدود بمعرّفات الكتالوج المعتمدة فقط.
ALTER TABLE store_items ADD COLUMN teaser INTEGER NOT NULL DEFAULT 0 CHECK (teaser IN (0, 1));
UPDATE store_items SET teaser=1 WHERE active=0 AND id IN (
  'catalog-l2-001','catalog-l2-002','catalog-l2-003','catalog-l2-004','catalog-l2-005','catalog-l2-006'
);
