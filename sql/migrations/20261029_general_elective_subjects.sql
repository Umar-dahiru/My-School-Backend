-- General and elective subject support. Safe to apply more than once.
ALTER TABLE class_subjects
  ADD COLUMN IF NOT EXISTS subject_type text NOT NULL DEFAULT 'general';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'class_subjects_subject_type_check') THEN
    ALTER TABLE class_subjects
      ADD CONSTRAINT class_subjects_subject_type_check
      CHECK (subject_type IN ('general', 'elective'));
  END IF;
END $$;

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS elective_subject_id uuid REFERENCES subjects (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS students_elective_subject_idx
  ON students (elective_subject_id);
