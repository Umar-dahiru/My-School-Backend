import test from 'node:test';
import assert from 'node:assert/strict';

test('PostgreSQL schema includes the report workflow and configured grading constraints', {
  skip: process.env.TEST_DATABASE_REQUIRED !== 'true',
}, async () => {
  const { query } = await import('../db.js');

  const tables = await query(
    `select to_regclass('public.student_report_evaluations') as evaluations,
            to_regclass('public.grading_level_settings') as grading,
            to_regclass('public.assessment_sheets') as sheets`
  );

  assert.ok(tables.rows[0].evaluations, 'report evaluation table must exist');
  assert.ok(tables.rows[0].grading, 'grading settings table must exist');
  assert.ok(tables.rows[0].sheets, 'assessment sheets table must exist');

  const columns = await query(
    `select 1
       from information_schema.columns
      where table_schema = 'public'
        and table_name = 'assessment_sheets'
        and column_name = 'grading_config'`
  );
  assert.equal(columns.rowCount, 1, 'assessment sheets must store a grading snapshot');

  const checks = await query(
    `select conname, pg_get_constraintdef(oid) as definition
       from pg_constraint
      where (conrelid = 'public.assessments'::regclass and conname = 'assessments_ca1_check')
         or (conrelid = 'public.student_class_history'::regclass and conname = 'student_class_history_action_check')`
  );

  const scoreCheck = checks.rows.find((row) => row.conname === 'assessments_ca1_check');
  const historyCheck = checks.rows.find((row) => row.conname === 'student_class_history_action_check');

  assert.match(scoreCheck?.definition || '', /100/, 'assessment component check must allow configured 0–100 maxima');
  assert.match(historyCheck?.definition || '', /Repeated/, 'history check must allow repeated students');

  const rls = await query(
    `select relrowsecurity
       from pg_class
      where oid = 'public.student_report_evaluations'::regclass`
  );
  assert.equal(rls.rows[0].relrowsecurity, true, 'report evaluation table must have RLS enabled');

  const defaults = await query(
    `select config
       from grading_level_settings
      where level = 'Primary'`
  );
  assert.deepEqual(defaults.rows[0]?.config?.caMarks, [15, 15, 10]);
  assert.equal(defaults.rows[0]?.config?.examMarks, 60);

  const migrations = await query('select count(*)::int as count from schema_migrations');
  assert.equal(migrations.rows[0].count, 3, 'schema and both incremental migrations must be recorded');
});
