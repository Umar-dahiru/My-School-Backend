-- Per-level grading configuration and immutable assessment-sheet snapshots.
-- Safe to apply repeatedly. Does not modify scores or delete existing records.

BEGIN;

CREATE TABLE IF NOT EXISTS grading_level_settings (
  level       text PRIMARY KEY
              CHECK (level IN ('Nursery', 'Primary', 'JSS', 'SSS')),
  config      jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Preserve any administrator configuration that may already exist.
INSERT INTO grading_level_settings (level, config)
SELECT levels.level,
       jsonb_build_object(
         'version', 1,
         'caCount', 3,
         'caMarks', jsonb_build_array(10, 10, 10),
         'examMarks', 70,
         'grades', jsonb_build_array(
           jsonb_build_object('min', 80, 'grade', 'A', 'remark', 'Excellent'),
           jsonb_build_object('min', 70, 'grade', 'B', 'remark', 'Very Good'),
           jsonb_build_object('min', 60, 'grade', 'C', 'remark', 'Good'),
           jsonb_build_object('min', 50, 'grade', 'D', 'remark', 'Credit'),
           jsonb_build_object('min', 40, 'grade', 'E', 'remark', 'Pass'),
           jsonb_build_object('min', 0,  'grade', 'F', 'remark', 'Fail')
         )
       )
  FROM unnest(ARRAY['Nursery', 'Primary', 'JSS', 'SSS']::text[]) AS levels(level)
ON CONFLICT (level) DO NOTHING;

ALTER TABLE assessment_sheets
  ADD COLUMN IF NOT EXISTS grading_config jsonb;

-- Snapshot the current level configuration only for sheets that do not
-- already have one. Existing snapshots and all assessment scores stay intact.
UPDATE assessment_sheets AS sh
   SET grading_config = gls.config
  FROM classes AS c
  JOIN grading_level_settings AS gls ON gls.level = c.level
 WHERE c.id = sh.class_id
   AND sh.grading_config IS NULL;

ALTER TABLE grading_level_settings ENABLE ROW LEVEL SECURITY;

COMMIT;
