import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../sql/migrations/20261209_nextech_tenant_unique_constraints.sql', import.meta.url),
  'utf8'
);

test('tenant uniqueness migration covers all legacy school-owned business keys', () => {
  const expected = [
    "('classes', array['name']::text[])",
    "('subjects', array['name']::text[])",
    "('subjects', array['code']::text[])",
    "('students', array['admission_no']::text[])",
    "('teacher_assignments', array['teacher_id', 'class_id', 'subject_id', 'academic_year']::text[])",
    "('assessments', array['student_id', 'subject_id', 'term', 'academic_year']::text[])",
    "('announcement_deliveries', array['announcement_id', 'email']::text[])",
    "('attendance', array['student_id', 'attendance_date']::text[])",
    "('exam_papers', array['class_id', 'subject_id', 'academic_year', 'term']::text[])",
    "('exam_questions', array['paper_id', 'position']::text[])",
    "('assessment_sheets', array['class_id', 'subject_id', 'academic_year', 'term']::text[])",
    "('announcement_sms', array['announcement_id', 'phone']::text[])",
    "('term_attendance_sheets', array['class_id', 'academic_year', 'term']::text[])",
  ];

  for (const entry of expected) assert.ok(migration.includes(entry), `Missing tenant key: ${entry}`);
  assert.match(migration, /array\['school_id'\]::text\[\] \|\| target\.business_columns/);
  assert.match(migration, /apply the tenant foundation first/);
});

test('tenant uniqueness migration preserves unrelated constraints and is guarded by tenant columns', () => {
  assert.match(migration, /c\.contype = 'u'/);
  assert.match(migration, /\) = target\.business_columns/);
  assert.match(migration, /information_schema\.columns/);
  assert.match(migration, /raise exception 'Expected tenant-owned table % is missing'/);
  assert.doesNotMatch(migration, /drop table/i);
});
