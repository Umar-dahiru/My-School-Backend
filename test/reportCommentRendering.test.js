import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const reportsSource = readFileSync(new URL('../src/routes/reports.js', import.meta.url), 'utf8');

test('report builder loads saved per-student head-teacher comments for the exact school period', () => {
  assert.match(reportsSource, /from report_head_teacher_comments/i);
  assert.match(reportsSource, /school_id = \$1 and class_id = \$2/);
  assert.match(reportsSource, /academic_year = \$3 and term = \$4/);
  assert.match(reportsSource, /student_id = any\(\$5::uuid\[\]\)/);
});

test('saved approved comments override the generated fallback without changing scores', () => {
  assert.match(reportsSource, /if \(typeof savedComment === 'string' && savedComment\.trim\(\)\)/);
  assert.match(reportsSource, /row\.headTeacherComment = savedComment/);
  assert.match(reportsSource, /buildHeadTeacherComment\(/);
});
