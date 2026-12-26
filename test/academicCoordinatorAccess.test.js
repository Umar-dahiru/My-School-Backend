import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES,
  academicCoordinatorReadOnly,
  adminOnly,
  requireRole,
} from '../src/middleware/auth.js';

function invoke(middleware, { role = 'academic_coordinator', method = 'GET', path = '/api/classes' } = {}) {
  let called = false;
  let error;
  middleware({ method, originalUrl: path, path, user: { id: 'user-a', role, schoolId: 'school-a' } }, {}, (nextError) => {
    called = true;
    error = nextError;
  });
  return { called, error };
}

test('academic coordinator allowlist is explicit and excludes administrative routes', () => {
  assert.ok(ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES.includes('/api/students'));
  assert.ok(ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES.includes('/api/results'));
  assert.ok(!ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES.includes('/api/teachers'));
  assert.ok(!ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES.includes('/api/billing'));
});

test('academic coordinator can read academic endpoints in the active school', () => {
  for (const path of ['/api/classes', '/api/students/abc', '/api/assessments/sheet', '/api/reports/class/abc']) {
    const result = invoke(academicCoordinatorReadOnly, { path });
    assert.equal(result.called, true);
    assert.equal(result.error, undefined);
  }
});

test('academic coordinator cannot write or read non-academic routes', () => {
  for (const [method, path] of [
    ['POST', '/api/students'], ['PUT', '/api/classes/abc'], ['DELETE', '/api/results/abc'],
    ['GET', '/api/billing/subscription'], ['GET', '/api/settings'], ['GET', '/api/teachers'],
  ]) {
    const result = invoke(academicCoordinatorReadOnly, { method, path });
    assert.equal(result.called, true);
    assert.equal(result.error?.status, 403);
    assert.match(result.error.message, /read academic records|Changes are not permitted/i);
  }
});

test('academic coordinator can pass teacher/admin route guards for whitelisted GET routes only', () => {
  assert.equal(invoke(requireRole('admin', 'teacher'), { path: '/api/classes' }).error, undefined);
  assert.equal(invoke(adminOnly, { path: '/api/promotions/classes/abc' }).error, undefined);
  assert.equal(invoke(requireRole('admin', 'teacher'), { method: 'POST', path: '/api/classes' }).error?.status, 403);
  assert.equal(invoke(adminOnly, { method: 'GET', path: '/api/teachers' }).error?.status, 403);
  assert.equal(invoke(adminOnly, { method: 'POST', path: '/api/promotions/promote' }).error?.status, 403);
});

test('ordinary teachers do not inherit the coordinator restriction or admin privilege', () => {
  assert.equal(invoke(academicCoordinatorReadOnly, { role: 'teacher', path: '/api/billing/subscription' }).error, undefined);
  assert.equal(invoke(adminOnly, { role: 'teacher', path: '/api/classes' }).error?.status, 403);
});
