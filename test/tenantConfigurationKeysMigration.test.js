import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../sql/migrations/20261212_nextech_tenant_configuration_keys.sql', import.meta.url),
  'utf8'
);

test('tenant configuration migration replaces legacy global keys with school-scoped keys', () => {
  const expected = [
    "('settings', array['id']::text[], array['school_id']::text[]",
    "('report_header', array['id']::text[], array['school_id']::text[]",
    "('report_periods', array['academic_year', 'term']::text[], array['school_id', 'academic_year', 'term']::text[]",
    "('report_fees', array['academic_year', 'term', 'level']::text[], array['school_id', 'academic_year', 'term', 'level']::text[]",
    "('report_level_signatures', array['level']::text[], array['school_id', 'level']::text[]",
    "('education_level_settings', array['level']::text[], array['school_id', 'level']::text[]",
    "('report_level_layouts', array['level']::text[], array['school_id', 'level']::text[]",
    "('report_level_development_settings', array['level']::text[], array['school_id', 'level']::text[]",
    "('grading_level_settings', array['level']::text[], array['school_id', 'level']::text[]",
    "('admission_level_settings', array['level']::text[], array['school_id', 'level']::text[]",
    "('report_student_development_assessments'",
    "('report_head_teacher_comments'",
    "('report_head_teacher_signatures'",
    "('report_head_teacher_class_comments'",
    "('term_attendance_records'",
  ];

  for (const entry of expected) assert.ok(migration.includes(entry), `Missing tenant key definition: ${entry}`);
  assert.match(migration, /alter table %I drop constraint %I/);
  assert.match(migration, /add constraint %I unique \(%s\)/);
  assert.match(migration, /is_nullable = 'NO'/);
  assert.match(migration, /Unexpected primary key/);
  assert.match(migration, /begin;[\s\S]*commit;/i);
});

test('report header receives a per-school unique key while retaining its legacy fixed ID', () => {
  assert.match(migration, /report_header', array\['id'\]::text\[\], array\['school_id'\]::text\[\]/);
});
