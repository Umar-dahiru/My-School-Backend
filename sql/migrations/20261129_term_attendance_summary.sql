-- Manual term attendance summary. This migration only creates new tables;
-- it does not update, backfill, or delete daily attendance or student records.
BEGIN;

CREATE TABLE IF NOT EXISTS term_attendance_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  academic_year text NOT NULL,
  term text NOT NULL CHECK (term IN ('First Term', 'Second Term', 'Third Term')),
  total_school_days integer NOT NULL CHECK (total_school_days BETWEEN 1 AND 366),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (class_id, academic_year, term)
);

CREATE TABLE IF NOT EXISTS term_attendance_records (
  sheet_id uuid NOT NULL REFERENCES term_attendance_sheets(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  present integer NOT NULL DEFAULT 0 CHECK (present >= 0),
  absent integer NOT NULL DEFAULT 0 CHECK (absent >= 0),
  late integer NOT NULL DEFAULT 0 CHECK (late >= 0),
  excused integer NOT NULL DEFAULT 0 CHECK (excused >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sheet_id, student_id)
);

CREATE INDEX IF NOT EXISTS term_attendance_sheets_period_idx
  ON term_attendance_sheets (academic_year, term, class_id);
ALTER TABLE term_attendance_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE term_attendance_records ENABLE ROW LEVEL SECURITY;

COMMIT;
