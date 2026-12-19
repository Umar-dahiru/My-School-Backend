import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveInitialTeacherPassword } from '../src/utils/teacherCredentials.js';

test('production teacher creation requires an explicit password', () => {
  assert.throws(
    () => resolveInitialTeacherPassword('', { isProduction: true, developmentDefault: 'teacher123' }),
    /Use at least 8 characters|expected string/i
  );
});

test('development may use the configured fallback password', () => {
  assert.equal(
    resolveInitialTeacherPassword('', { isProduction: false, developmentDefault: 'local-teacher-pass' }),
    'local-teacher-pass'
  );
});

test('explicit teacher passwords are used in every environment', () => {
  assert.equal(
    resolveInitialTeacherPassword('A-Strong-Teacher-Password', { isProduction: true }),
    'A-Strong-Teacher-Password'
  );
});
