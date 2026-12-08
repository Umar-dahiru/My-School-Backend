import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../sql/migrations/20261212_nextech_tenant_association_keys.sql', import.meta.url),
  'utf8'
);

test('association table primary keys include school_id', () => {
  const expected = [
    "('class_subjects', array['class_id', 'subject_id']::text[], array['school_id', 'class_id', 'subject_id']::text[]",
    "('announcement_reads', array['announcement_id', 'user_id']::text[], array['school_id', 'announcement_id', 'user_id']::text[]",
    "('assessment_drafts', array['sheet_id', 'student_id']::text[], array['school_id', 'sheet_id', 'student_id']::text[]",
    "('term_attendance_records', array['sheet_id', 'student_id']::text[], array['school_id', 'sheet_id', 'student_id']::text[]",
  ];
  for (const entry of expected) assert.ok(migration.includes(entry), `Missing association key conversion: ${entry}`);
  assert.match(migration, /is_nullable = 'NO'/);
  assert.match(migration, /Unexpected primary key/);
  assert.match(migration, /alter table %I drop constraint %I/);
  assert.match(migration, /add constraint %I primary key \(%s\)/);
});
