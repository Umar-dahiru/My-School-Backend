import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('assessment and result upserts target tenant-aware unique keys', () => {
  const results = read('../src/routes/results.js');
  const assessments = read('../src/routes/assessments.js');
  const store = read('../src/utils/resultsStore.js');

  assert.match(results, /on conflict \(school_id, class_id, subject_id, academic_year, term\)/i);
  assert.match(assessments, /on conflict \(school_id, class_id, subject_id, academic_year, term\)/i);
  assert.match(store, /on conflict \(school_id, student_id, subject_id, term, academic_year\)/i);
});

test('attendance, messaging, and term attendance upserts target tenant-aware unique keys', () => {
  const attendance = read('../src/routes/attendance.js');
  const queues = read('../src/services/queues.js');
  const termAttendance = read('../src/routes/termAttendance.js');

  assert.match(attendance, /on conflict \(school_id, student_id, attendance_date\)/i);
  assert.match(queues, /on conflict \(school_id, announcement_id, email\)/i);
  assert.equal((queues.match(/on conflict \\(school_id, announcement_id, phone\\) do nothing/gi) || []).length, 2);
  assert.match(termAttendance, /on conflict \(school_id, class_id, academic_year, term\)/i);
});
