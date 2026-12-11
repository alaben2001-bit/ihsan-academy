-- Educational (tarbawi) levels per group.
-- Additive and idempotent: current classifications and their audit events are
-- stored as academy_records collections ('group_education_levels' and
-- 'group_education_level_events'). This migration only adds the lookup indexes
-- used by those collections; it creates no student data and touches no
-- existing table, point event, attendance or memorization record.

CREATE INDEX IF NOT EXISTS idx_records_edu_levels_group_student
  ON academy_records(collection, group_id, student_id);

CREATE INDEX IF NOT EXISTS idx_records_edu_level_events_group_updated
  ON academy_records(collection, group_id, updated_at DESC);
