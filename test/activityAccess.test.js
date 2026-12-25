import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/routes/activity.js', import.meta.url), 'utf8');

test('activity log is explicitly limited to school admins and teachers', () => {
  assert.match(source, /router\.use\(requireRole\('admin', 'teacher'\)\)/);
  assert.match(source, /if \(req\.user\.role === 'teacher'\)\s*\{\s*filter\.add\('user_id = \?', req\.user\.id\)/);
  assert.match(source, /filter\.add\('school_id = \?', req\.user\.schoolId\)/);
});
