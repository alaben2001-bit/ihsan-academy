-- 0013_dedup_maqala_student.sql
-- Owner-approved deduplication (2026-12-07):
--   * Zakaria Hub al-Rih belongs to Abu Ubaida. The pre-flight inventory found
--     no Zakaria Hub al-Rih student row in Al-Rahma, so the guarded Al-Rahma
--     deletes below are expected to affect 0 rows and must never touch the
--     Abu Ubaida row.
--   * The two Maqala student rows are merged in favour of the newer
--     "عبد اللطيف مقالة" row in Sheikh Shuaib's Masjid al-Rahman group. The
--     older "مقالة عبد اللطيف" row in Al-Rahma has no point/Quran/competition
--     references (verified read-only before this migration); only its student
--     row, student user row, and student_cards record are removed.
-- Backup tables are populated first and are idempotent. Restore by inserting
-- the backed-up user, student, then academy_records rows back (see
-- scripts/cards-d1-merge-restore-test.mjs for the tested restore procedure).

CREATE TABLE IF NOT EXISTS _backup_0013_students (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  display_name TEXT,
  group_id TEXT,
  active INTEGER,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS _backup_0013_users (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  identity_normalized TEXT,
  password_hash TEXT,
  role TEXT,
  active INTEGER,
  created_at TEXT,
  must_change_password INTEGER
);

CREATE TABLE IF NOT EXISTS _backup_0013_academy_records (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  owner_user_id TEXT,
  group_id TEXT,
  student_id TEXT,
  payload_json TEXT NOT NULL,
  updated_at TEXT,
  PRIMARY KEY (collection, id)
);

-- 1) Backup first (all rows this migration may touch, plus the approved row).
INSERT OR IGNORE INTO _backup_0013_students (id, user_id, display_name, group_id, active, created_at)
SELECT id, user_id, display_name, group_id, active, created_at
  FROM students
 WHERE id IN (
   '09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d',
   'student-20261126-maqala-abdellatif',
   'aa2d4f83-f5a5-467e-b711-34589568c491'
 );

INSERT OR IGNORE INTO _backup_0013_users (id, display_name, identity_normalized, password_hash, role, active, created_at, must_change_password)
SELECT id, display_name, identity_normalized, password_hash, role, active, created_at, must_change_password
  FROM users
 WHERE id IN (
   '0bb75b55-a7b8-4280-bd18-2934ece0bd37',
   'ac91d473-96ef-4d36-9e6b-c9fc0316b775',
   'd7588198-cd17-4905-be5b-91fe6b6dd065'
 );

INSERT OR IGNORE INTO _backup_0013_academy_records (collection, id, owner_user_id, group_id, student_id, payload_json, updated_at)
SELECT collection, id, owner_user_id, group_id, student_id, payload_json, updated_at
  FROM academy_records
 WHERE collection = 'student_cards'
   AND (id IN (
          '09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d',
          'student-20261126-maqala-abdellatif',
          'aa2d4f83-f5a5-467e-b711-34589568c491'
        )
     OR student_id IN (
          '09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d',
          'student-20261126-maqala-abdellatif',
          'aa2d4f83-f5a5-467e-b711-34589568c491'
        ));

-- 2) Zakaria Hub al-Rih: remove only an Al-Rahma copy if one exists.
--    The verified production row is in Abu Ubaida, so these affect 0 rows.
DELETE FROM academy_records
 WHERE collection = 'student_cards'
   AND student_id = '09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d'
   AND EXISTS (
     SELECT 1 FROM students
      WHERE id = '09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d'
        AND group_id = 'offline-872eba9b-ccca-42b1-94c3-09bf6f3a1773'
   );

DELETE FROM students
 WHERE id = '09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d'
   AND group_id = 'offline-872eba9b-ccca-42b1-94c3-09bf6f3a1773';

DELETE FROM users
 WHERE id = '0bb75b55-a7b8-4280-bd18-2934ece0bd37'
   AND display_name = 'زكرياء هب الريح'
   AND role = 'student'
   AND NOT EXISTS (SELECT 1 FROM students WHERE user_id = '0bb75b55-a7b8-4280-bd18-2934ece0bd37');

-- 3) Maqala merge: remove the older Al-Rahma duplicate and its card.
--    The approved newer row (aa2d4f83... / عبد اللطيف مقالة) is not touched.
DELETE FROM academy_records
 WHERE collection = 'student_cards'
   AND student_id = 'student-20261126-maqala-abdellatif';

DELETE FROM students
 WHERE id = 'student-20261126-maqala-abdellatif'
   AND display_name = 'مقالة عبد اللطيف'
   AND group_id = 'offline-872eba9b-ccca-42b1-94c3-09bf6f3a1773';

DELETE FROM users
 WHERE id = 'ac91d473-96ef-4d36-9e6b-c9fc0316b775'
   AND display_name = 'مقالة عبد اللطيف'
   AND role = 'student'
   AND NOT EXISTS (SELECT 1 FROM students WHERE user_id = 'ac91d473-96ef-4d36-9e6b-c9fc0316b775');
