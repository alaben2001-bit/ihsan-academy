-- تدقيق بطاقات الطلاب — قراءة فقط (SELECT فقط، بلا أي كتابة)
-- قاعدة: ihsan-academy-students — 33123c73-73a0-4eba-9b48-d3ed5ac92266
-- التشغيل: Cloudflare Dashboard ← Workers & Pages ← D1 ← ihsan-academy-students ← Console
-- نفّذ كل استعلام على حدة وأرسل الناتج كما هو (بلا رموز QR — لا يحتوي أي استعلام هنا على tokens).

-- 1) الإحصاء المجمل
SELECT
  (SELECT COUNT(*) FROM students WHERE active = 1) AS active_students,
  (SELECT COUNT(*) FROM students) AS all_students,
  (SELECT COUNT(*) FROM academy_records WHERE collection = 'student_cards') AS card_records,
  (SELECT COUNT(DISTINCT s.id)
     FROM students s
    WHERE s.active = 1
      AND NOT EXISTS (
        SELECT 1 FROM academy_records r
         WHERE r.collection = 'student_cards'
           AND (r.id = s.id OR r.student_id = s.id)
      )) AS students_without_card,
  (SELECT COUNT(*)
     FROM students s
    WHERE s.active = 1
      AND (SELECT COUNT(*) FROM academy_records r
            WHERE r.collection = 'student_cards'
              AND (r.id = s.id OR r.student_id = s.id)) > 1) AS students_with_duplicate_records,
  (SELECT COUNT(*)
     FROM academy_records r
    WHERE r.collection = 'student_cards'
      AND (json_extract(r.payload_json, '$.id') IS NOT r.student_id
        OR json_extract(r.payload_json, '$.student_id') IS NOT r.student_id)) AS records_with_identity_mismatch;

-- 2) الأفواج وعدد الطلاب النشطين في كل فوج (للمطابقة)
SELECT g.id, g.name AS group_name, COALESCE(sc.name, '') AS school_name,
       COUNT(s.id) AS active_students
  FROM groups g
  LEFT JOIN quran_schools sc ON sc.id = g.school_id
  LEFT JOIN students s ON s.group_id = g.id AND s.active = 1
 WHERE g.active = 1
 GROUP BY g.id, g.name, sc.name
 ORDER BY sc.name, g.name;

-- 3) الطلاب الثلاثة المطلوبون (بلا رموز QR)
SELECT s.id, s.display_name, s.active,
       COALESCE(g.name, '') AS group_name,
       COALESCE(sc.name, '') AS school_name,
       (SELECT COUNT(*) FROM academy_records r
         WHERE r.collection = 'student_cards'
           AND (r.id = s.id OR r.student_id = s.id)) AS card_records,
       (SELECT MAX(r.id) FROM academy_records r
         WHERE r.collection = 'student_cards' AND r.student_id = s.id AND r.id = s.id) AS canonical_card_id,
       (SELECT MAX(r.id) FROM academy_records r
         WHERE r.collection = 'student_cards' AND r.student_id = s.id AND r.id <> s.id) AS extra_card_id
  FROM students s
  LEFT JOIN groups g ON g.id = s.group_id
  LEFT JOIN quran_schools sc ON sc.id = g.school_id
 WHERE s.display_name LIKE '%هب الريح%'
    OR s.display_name LIKE '%عبد اللطيف%'
    OR s.display_name LIKE '%محنان%'
 ORDER BY s.display_name;

-- 4) الطلاب الذين لديهم سجلات بطاقة مكررة (مراجعة بشرية، بلا حذف أو دمج)
SELECT s.id, s.display_name, COALESCE(g.name, '') AS group_name,
       COUNT(r.id) AS card_records
  FROM students s
  JOIN academy_records r
    ON r.collection = 'student_cards'
   AND (r.id = s.id OR r.student_id = s.id)
  LEFT JOIN groups g ON g.id = s.group_id
 WHERE s.active = 1
 GROUP BY s.id, s.display_name, g.name
HAVING COUNT(r.id) > 1
 ORDER BY card_records DESC, s.display_name;
