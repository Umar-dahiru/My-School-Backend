import test from 'node:test';
import assert from 'node:assert/strict';
import { requireNonParentAccount } from '../src/routes/auth.js';
import { requireRole } from '../src/middleware/auth.js';

test('parent tokens cannot access school/platform user profile, language or password handlers', () => {
  let received;
  requireNonParentAccount({ user: { id: 'parent-id', isParent: true, role: 'parent' } }, {}, (error) => {
    received = error;
  });
  assert.equal(received?.status, 403);
  assert.match(received.message, /Parent Portal account settings/i);
});

test('school members and platform administrators can use their account settings', () => {
  for (const user of [
    { id: 'school-user-id', role: 'admin', schoolId: 'school-id' },
    { id: 'platform-user-id', role: 'platform_admin', isPlatformAdmin: true },
  ]) {
    let called = false;
    requireNonParentAccount({ user }, {}, (error) => {
      assert.equal(error, undefined);
      called = true;
    });
    assert.equal(called, true);
  }
});


test('profile photo staff routes allow only school administrators and teachers', () => {
  for (const role of ['admin', 'teacher']) {
    let passed = false;
    requireRole('admin', 'teacher')({ user: { role } }, {}, (error) => {
      assert.equal(error, undefined);
      passed = true;
    });
    assert.equal(passed, true);
  }

  for (const role of ['parent', 'platform_admin', 'student', undefined]) {
    let received;
    requireRole('admin', 'teacher')({ user: role ? { role } : {} }, {}, (error) => {
      received = error;
    });
    assert.equal(received?.status, 403);
  }
});
