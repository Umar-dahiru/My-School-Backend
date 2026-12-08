import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../sql/migrations/20261210_nextech_core_tenant_foreign_keys.sql', import.meta.url),
  'utf8'
);

test('core tenant foreign-key migration creates referenced school/id keys', () => {
  for (const table of ['classes', 'subjects', 'students']) {
    assert.ok(
      migration.includes(`('${table}', array['school_id', 'id']::text[])`),
      `Missing composite parent key for ${table}`
    );
  }
});

test('core tenant foreign-key migration covers same-school academic relationships', () => {
  const relations = [
    "('classes', 'class_teacher_id', 'school_memberships', 'user_id', 'SET NULL (class_teacher_id)')",
    "('class_subjects', 'class_id', 'classes', 'id', 'CASCADE')",
    "('class_subjects', 'subject_id', 'subjects', 'id', 'CASCADE')",
    "('students', 'class_id', 'classes', 'id', 'RESTRICT')",
    "('students', 'elective_subject_id', 'subjects', 'id', 'SET NULL (elective_subject_id)')",
    "('teacher_assignments', 'teacher_id', 'school_memberships', 'user_id', 'CASCADE')",
    "('teacher_assignments', 'class_id', 'classes', 'id', 'CASCADE')",
    "('teacher_assignments', 'subject_id', 'subjects', 'id', 'CASCADE')",
    "('assessments', 'student_id', 'students', 'id', 'CASCADE')",
    "('assessments', 'class_id', 'classes', 'id', 'RESTRICT')",
    "('assessments', 'subject_id', 'subjects', 'id', 'RESTRICT')",
    "('school_teacher_profiles', 'user_id', 'school_memberships', 'user_id', 'CASCADE')",
  ];

  for (const relation of relations) assert.ok(migration.includes(relation), `Missing tenant relationship: ${relation}`);
  assert.match(migration, /foreign key \(%s\) references %I \(%s\) on delete %s deferrable initially deferred/);
});

test('core tenant foreign-key migration checks prerequisite columns and avoids destructive table operations', () => {
  assert.match(migration, /information_schema\.columns/);
  assert.match(migration, /Composite tenant columns are missing/);
  assert.doesNotMatch(migration, /drop table/i);
});
