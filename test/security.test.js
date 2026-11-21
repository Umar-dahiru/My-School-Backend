import test from 'node:test';
import assert from 'node:assert/strict';
import { isRoleAllowed, isTokenVersionCurrent, resolveTeacherInitialPassword } from '../src/utils/security.js';

test('student and assessment collection allowlists accept only admin and teacher', () => {
  const allowed = ['admin', 'teacher'];
  assert.equal(isRoleAllowed('admin', allowed), true);
  assert.equal(isRoleAllowed('teacher', allowed), true);
  for (const role of ['bursar', 'cashier', 'student', 'parent']) assert.equal(isRoleAllowed(role, allowed), false);
});

test('JWT token version accepts current sessions and rejects revoked sessions', () => {
  assert.equal(isTokenVersionCurrent(0, 0), true);
  assert.equal(isTokenVersionCurrent(undefined, 0), true);
  assert.equal(isTokenVersionCurrent(0, 1), false);
  assert.equal(isTokenVersionCurrent(1, 2), false);
  assert.equal(isTokenVersionCurrent(2, 2), true);
});

test('invalid JWT token versions fail closed', () => {
  assert.equal(isTokenVersionCurrent(-1, 0), false);
  assert.equal(isTokenVersionCurrent('not-a-version', 0), false);
  assert.equal(isTokenVersionCurrent(0, 'not-a-version'), false);
});

test('explicit teacher passwords retain the existing minimum-length validation path', () => {
  assert.equal(resolveTeacherInitialPassword('password8', ''), 'password8');
});

test('predictable and short configured teacher defaults are rejected', () => {
  assert.equal(resolveTeacherInitialPassword(undefined, 'teacher123'), null);
  assert.equal(resolveTeacherInitialPassword(undefined, 'short-secret'), null);
  assert.equal(resolveTeacherInitialPassword('', ''), null);
});

test('a configured long teacher fallback is accepted', () => {
  const secret = '9f1d8a7c6b5e4d3c2b1a';
  assert.equal(resolveTeacherInitialPassword(undefined, secret), secret);
});
