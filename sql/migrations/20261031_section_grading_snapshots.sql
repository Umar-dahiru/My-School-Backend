-- Section-specific grading configuration and immutable assessment-sheet snapshots.
-- Existing scores and sheet statuses are not changed by this migration.

CREATE TABLE IF NOT EXISTS grading_level_settings (
  level text PRIMARY KEY CHECK (level IN ('Nursery', 'Primary', 'JSS', 'SSS')),
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO grading_level_settings (level, config)
SELECT level,
       jsonb_build_object(
         'version', 1,
         'caCount', 3,
         'caMarks', CASE WHEN level IN ('Nursery', 'Primary')
                         THEN '[15, 15, 15]'::jsonb
                         ELSE '[10, 10, 10]'::jsonb END,
         'examMarks', CASE WHEN level IN ('Nursery', 'Primary') THEN 55 ELSE 70 END,
         'grades', '[
           {"min": 80, "grade": "A", "remark": "Excellent"},
           {"min": 70, "grade": "B", "remark": "Very Good"},
           {"min": 60, "grade": "C", "remark": "Good"},
           {"min": 50, "grade": "D", "remark": "Credit"},
           {"min": 40, "grade": "E", "remark": "Pass"},
           {"min": 0, "grade": "F", "remark": "Fail"}
         ]'::jsonb
       )
  FROM unnest(ARRAY['Nursery', 'Primary', 'JSS', 'SSS']::text[]) AS level
ON CONFLICT (level) DO NOTHING;

ALTER TABLE grading_level_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE assessment_sheets
  ADD COLUMN IF NOT EXISTS grading_snapshot jsonb;

-- Ensure every pre-existing official result has a sheet wrapper. Existing
-- sheet rows are left untouched; only missing keys are created as approved.
INSERT INTO assessment_sheets
  (class_id, subject_id, academic_year, term, status, reviewed_at, grading_snapshot)
SELECT DISTINCT
       a.class_id, a.subject_id, a.academic_year, a.term, 'approved', now(),
       '{
         "version": 1,
         "caCount": 3,
         "caMarks": [10, 10, 10],
         "examMarks": 70,
         "grades": [
           {"min": 80, "grade": "A", "remark": "Excellent"},
           {"min": 70, "grade": "B", "remark": "Very Good"},
           {"min": 60, "grade": "C", "remark": "Good"},
           {"min": 50, "grade": "D", "remark": "Credit"},
           {"min": 40, "grade": "E", "remark": "Pass"},
           {"min": 0, "grade": "F", "remark": "Fail"}
         ]
       }'::jsonb
  FROM assessments a
ON CONFLICT (class_id, subject_id, academic_year, term) DO NOTHING;

-- Historical sheets keep the scoring rules that the live workflow used before
-- configurable grading was connected. This only adds metadata; it does not
-- update assessments, drafts, totals, approval state, or correction history.
UPDATE assessment_sheets
   SET grading_snapshot = '{
     "version": 1,
     "caCount": 3,
     "caMarks": [10, 10, 10],
     "examMarks": 70,
     "grades": [
       {"min": 80, "grade": "A", "remark": "Excellent"},
       {"min": 70, "grade": "B", "remark": "Very Good"},
       {"min": 60, "grade": "C", "remark": "Good"},
       {"min": 50, "grade": "D", "remark": "Credit"},
       {"min": 40, "grade": "E", "remark": "Pass"},
       {"min": 0, "grade": "F", "remark": "Fail"}
     ]
   }'::jsonb
 WHERE grading_snapshot IS NULL;

ALTER TABLE assessment_sheets ALTER COLUMN grading_snapshot SET NOT NULL;

-- The application validates each component against the snapshot for its sheet.
-- Broaden database component bounds so a legitimate custom distribution is not
-- rejected by the former fixed 10/70 limits. NOT VALID preserves legacy rows
-- while still enforcing these broad bounds for new writes.
ALTER TABLE assessments
  DROP CONSTRAINT IF EXISTS assessments_ca1_check,
  DROP CONSTRAINT IF EXISTS assessments_ca2_check,
  DROP CONSTRAINT IF EXISTS assessments_ca3_check,
  DROP CONSTRAINT IF EXISTS assessments_exam_check;

ALTER TABLE assessments
  ADD CONSTRAINT assessments_ca1_check CHECK (ca1 BETWEEN 0 AND 100) NOT VALID,
  ADD CONSTRAINT assessments_ca2_check CHECK (ca2 BETWEEN 0 AND 100) NOT VALID,
  ADD CONSTRAINT assessments_ca3_check CHECK (ca3 BETWEEN 0 AND 100) NOT VALID,
  ADD CONSTRAINT assessments_exam_check CHECK (exam BETWEEN 0 AND 100) NOT VALID;

ALTER TABLE assessment_drafts
  DROP CONSTRAINT IF EXISTS assessment_drafts_ca1_check,
  DROP CONSTRAINT IF EXISTS assessment_drafts_ca2_check,
  DROP CONSTRAINT IF EXISTS assessment_drafts_ca3_check,
  DROP CONSTRAINT IF EXISTS assessment_drafts_exam_check;

ALTER TABLE assessment_drafts
  ADD CONSTRAINT assessment_drafts_ca1_check CHECK (ca1 BETWEEN 0 AND 100) NOT VALID,
  ADD CONSTRAINT assessment_drafts_ca2_check CHECK (ca2 BETWEEN 0 AND 100) NOT VALID,
  ADD CONSTRAINT assessment_drafts_ca3_check CHECK (ca3 BETWEEN 0 AND 100) NOT VALID,
  ADD CONSTRAINT assessment_drafts_exam_check CHECK (exam BETWEEN 0 AND 100) NOT VALID;
