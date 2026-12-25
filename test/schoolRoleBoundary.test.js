import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('school-wide student, class, dashboard, and activity views fail closed for undefined roles', () => {
  for (const path of [
    '../src/routes/classes.js',
    '../src/routes/students.js',
    '../src/routes/dashboard.js',
    '../src/routes/activity.js',
    '../src/routes/assessments.js',
    '../src/routes/results.js',
    '../src/routes/exams.js',
  ]) {
    assert.match(source(path), /router\.use\(requireRole\('admin', 'teacher'\)\)/, path);
  }
});
