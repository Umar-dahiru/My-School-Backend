-- Change Head Teacher report comments to one shared comment per class,
-- academic year and term. Existing per-student comments are retained in the
-- original table; the latest non-empty comment is copied to the class record.

BEGIN;

CREATE TABLE IF NOT EXISTS report_head_teacher_class_comments (
  class_id      uuid NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  academic_year text NOT NULL,
  term          text NOT NULL CHECK (term IN ('First Term', 'Second Term', 'Third Term')),
  comment       text NOT NULL DEFAULT '',
  updated_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, academic_year, term)
);

ALTER TABLE report_head_teacher_class_comments ENABLE ROW LEVEL SECURITY;

-- Preserve existing text by choosing the most recently updated non-empty
-- student comment for each class/session/term. The old table is not dropped.
INSERT INTO report_head_teacher_class_comments
  (class_id, academic_year, term, comment, updated_by, updated_at)
SELECT DISTINCT ON (class_id, academic_year, term)
       class_id, academic_year, term, comment, updated_by, updated_at
  FROM report_head_teacher_comments
 WHERE btrim(comment) <> ''
 ORDER BY class_id, academic_year, term, updated_at DESC, student_id
ON CONFLICT (class_id, academic_year, term) DO NOTHING;

COMMIT;

-- Verify the class-wide comment table.
SELECT table_name
  FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name = 'report_head_teacher_class_comments';
