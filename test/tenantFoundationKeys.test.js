import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const foundation = readFileSync(
  new URL('../sql/migrations/20261207_nextech_multitenant_foundation.sql', import.meta.url),
  'utf8'
);

test('tenant foundation backfills school_id before applying tenant-owned keys', () => {
  assert.match(foundation, /update %I set school_id = \$1 where school_id is null/);
  assert.match(foundation, /alter table %I alter column school_id set not null/);
  assert.ok(foundation.indexOf('update %I set school_id') < foundation.indexOf('-- Convert singleton settings keys'));
});

test('tenant foundation converts legacy singleton and report keys to school-scoped keys', () => {
  for (const table of [
    'settings',
    'education_level_settings',
    'admission_level_settings',
    'grading_level_settings',
    'report_header',
    'report_periods',
    'report_fees',
    'report_level_signatures',
    'report_level_layouts',
    'report_level_development_settings',
    'report_student_development_assessments',
    'report_head_teacher_comments',
    'report_head_teacher_signatures',
    'report_head_teacher_class_comments',
  ]) {
    assert.ok(foundation.includes(`'${table}'`) || foundation.includes(`"${table}"`), `Missing tenant key conversion for ${table}`);
  }
  assert.match(foundation, /PRIMARY KEY \(school_id\)/);
  assert.match(foundation, /PRIMARY KEY \(school_id, level\)/);
  assert.match(foundation, /school_id, academic_year, term/);
});
