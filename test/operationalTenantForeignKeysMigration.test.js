import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../sql/migrations/20261211_nextech_operational_tenant_foreign_keys.sql', import.meta.url),
  'utf8'
);

test('operational tenant migration creates composite parent keys for operational records', () => {
  for (const table of ['announcements', 'exam_papers', 'assessment_sheets', 'term_attendance_sheets']) {
    assert.ok(
      migration.includes(`('${table}', array['school_id', 'id']::text[])`),
      `Missing composite parent key for ${table}`
    );
  }
});

test('operational tenant migration covers school-owned child relationships', () => {
  const relations = [
    "('student_class_history', 'student_id', 'students', 'id', 'CASCADE')",
    "('student_class_history', 'class_id', 'classes', 'id', 'CASCADE')",
    "('student_class_history', 'to_class_id', 'classes', 'id', 'SET NULL (to_class_id)')",
    "('announcements', 'class_id', 'classes', 'id', 'SET NULL (class_id)')",
    "('announcement_reads', 'announcement_id', 'announcements', 'id', 'CASCADE')",
    "('announcement_reads', 'user_id', 'school_memberships', 'user_id', 'CASCADE')",
    "('announcement_deliveries', 'announcement_id', 'announcements', 'id', 'CASCADE')",
    "('announcement_attachments', 'announcement_id', 'announcements', 'id', 'CASCADE')",
    "('announcement_sms', 'announcement_id', 'announcements', 'id', 'CASCADE')",
    "('attendance', 'student_id', 'students', 'id', 'CASCADE')",
    "('attendance', 'class_id', 'classes', 'id', 'CASCADE')",
    "('exam_papers', 'class_id', 'classes', 'id', 'CASCADE')",
    "('exam_papers', 'subject_id', 'subjects', 'id', 'CASCADE')",
    "('exam_questions', 'paper_id', 'exam_papers', 'id', 'CASCADE')",
    "('assessment_sheets', 'class_id', 'classes', 'id', 'CASCADE')",
    "('assessment_sheets', 'subject_id', 'subjects', 'id', 'CASCADE')",
    "('assessment_drafts', 'sheet_id', 'assessment_sheets', 'id', 'CASCADE')",
    "('assessment_drafts', 'student_id', 'students', 'id', 'CASCADE')",
    "('result_corrections', 'student_id', 'students', 'id', 'SET NULL (student_id)')",
    "('result_corrections', 'class_id', 'classes', 'id', 'SET NULL (class_id)')",
    "('result_corrections', 'subject_id', 'subjects', 'id', 'SET NULL (subject_id)')",
    "('attendance_edit_requests', 'class_id', 'classes', 'id', 'CASCADE')",
    "('attendance_edit_requests', 'requested_by', 'school_memberships', 'user_id', 'CASCADE')",
    "('report_student_development_assessments', 'student_id', 'students', 'id', 'CASCADE')",
    "('report_student_development_assessments', 'class_id', 'classes', 'id', 'CASCADE')",
    "('report_head_teacher_comments', 'student_id', 'students', 'id', 'CASCADE')",
    "('report_head_teacher_comments', 'class_id', 'classes', 'id', 'CASCADE')",
    "('report_head_teacher_signatures', 'class_id', 'classes', 'id', 'CASCADE')",
    "('report_head_teacher_class_comments', 'class_id', 'classes', 'id', 'CASCADE')",
    "('term_attendance_sheets', 'class_id', 'classes', 'id', 'CASCADE')",
    "('term_attendance_records', 'sheet_id', 'term_attendance_sheets', 'id', 'CASCADE')",
    "('term_attendance_records', 'student_id', 'students', 'id', 'CASCADE')",
  ];

  for (const relation of relations) assert.ok(migration.includes(relation), `Missing tenant relationship: ${relation}`);
  assert.match(migration, /foreign key \(%s\) references %I \(%s\) on delete %s deferrable initially deferred/);
});

test('operational tenant migration leaves global audit actor identity references untouched', () => {
  assert.doesNotMatch(migration, /'created_by', 'school_memberships'/);
  assert.doesNotMatch(migration, /'updated_by', 'school_memberships'/);
  assert.match(migration, /information_schema\.columns/);
  assert.doesNotMatch(migration, /drop table/i);
});

test('operational migration does not reference the retired announcement audio table', () => {
  const schema = readFileSync(
    new URL('../sql/schema.sql', import.meta.url),
    'utf8'
  );
  assert.match(schema, /drop table if exists announcement_audio/i);
  assert.doesNotMatch(migration, /announcement_audio/);
});
