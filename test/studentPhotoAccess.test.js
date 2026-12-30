import test from 'node:test';
import assert from 'node:assert/strict';
import { canManageStudentPhoto } from '../src/utils/studentPhotoAccess.js';

const assignments = new Map([
  ['teacher-in', new Set(['class-a'])],
  ['teacher-out', new Set(['class-b'])],
]);
async function classAccess(user, classId) {
  if (user.membershipRole === 'school_admin' || user.role === 'admin') return true;
  return Boolean(assignments.get(user.id)?.has(classId));
}

test('school admin can add, change and remove photos for any student in their school', async () => {
  const admin = { id: 'admin-1', role: 'admin', membershipRole: 'school_admin', schoolId: 'school-1' };
  assert.equal(await canManageStudentPhoto(admin, 'class-a', classAccess), true);
  assert.equal(await canManageStudentPhoto(admin, 'class-b', classAccess), true);
});

test('teacher cannot add, change or remove student photos, even in an assigned class', async () => {
  const teacher = { id: 'teacher-in', role: 'teacher', schoolId: 'school-1' };
  assert.equal(await canManageStudentPhoto(teacher, 'class-a', classAccess), false);
});

test('teacher outside a class cannot manage student photos', async () => {
  const teacher = { id: 'teacher-out', role: 'teacher', schoolId: 'school-1' };
  assert.equal(await canManageStudentPhoto(teacher, 'class-a', classAccess), false);
});

test('parents cannot manage student photos through the staff access helper', async () => {
  const parent = { id: 'parent-1', role: 'parent', isParent: true };
  assert.equal(await canManageStudentPhoto(parent, 'class-a', async () => true), false);
});

test('unauthenticated callers cannot manage student photos', async () => {
  assert.equal(await canManageStudentPhoto(null, 'class-a', async () => true), false);
});
