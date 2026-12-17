-- Head Teacher comments and signature on student report cards.
-- Comments are stored per student/class/session/term. The signature is stored
-- once per class/session/term and shared by that class's report cards.

BEGIN;

CREATE TABLE IF NOT EXISTS report_head_teacher_comments (
  student_id    uuid NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  class_id      uuid NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  academic_year text NOT NULL,
  term          text NOT NULL CHECK (term IN ('First Term', 'Second Term', 'Third Term')),
  comment       text NOT NULL DEFAULT '',
  updated_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, class_id, academic_year, term)
);

CREATE TABLE IF NOT EXISTS report_head_teacher_signatures (
  class_id          uuid NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  academic_year     text NOT NULL,
  term              text NOT NULL CHECK (term IN ('First Term', 'Second Term', 'Third Term')),
  head_teacher_name text NOT NULL DEFAULT '',
  signature         text NOT NULL DEFAULT '',
  updated_by        uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, academic_year, term)
);

ALTER TABLE report_head_teacher_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_head_teacher_signatures ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS report_head_teacher_comments_period_idx
  ON report_head_teacher_comments (class_id, academic_year, term, student_id);

-- Rename the existing checkbox in-place. Its saved true/false value is retained.
UPDATE report_level_layouts
   SET sections = (sections - 'assistantClassTeacherComment')
                  || jsonb_build_object(
                       'headTeacherComment',
                       COALESCE(
                         sections -> 'headTeacherComment',
                         sections -> 'assistantClassTeacherComment',
                         'false'::jsonb
                       )
                     ),
       updated_at = now()
 WHERE sections ? 'assistantClassTeacherComment';

COMMIT;
