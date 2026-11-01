-- Per-education-section elective-course policy.
-- Initial values reflect current elective assignments, preserving existing class behaviour.

BEGIN;

CREATE TABLE IF NOT EXISTS education_level_settings (
  level text PRIMARY KEY CHECK (level IN ('Nursery', 'Primary', 'JSS', 'SSS')),
  electives_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO education_level_settings (level, electives_enabled)
SELECT levels.level,
       EXISTS (
         SELECT 1 FROM classes c
         JOIN class_subjects cs ON cs.class_id = c.id
         WHERE c.level = levels.level AND cs.subject_type = 'elective'
       )
  FROM unnest(ARRAY['Nursery', 'Primary', 'JSS', 'SSS']::text[]) AS levels(level)
ON CONFLICT (level) DO NOTHING;

ALTER TABLE education_level_settings ENABLE ROW LEVEL SECURITY;

COMMIT;
