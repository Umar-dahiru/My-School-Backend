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

test('teacher can upload, replace and delete photos for an assigned class', async () => {
  const teacher = { id: 'teacher-in', role: 'teacher', schoolId: 'school-1' };
  assert.equal(await canManageStudentPhoto(teacher, 'class-a', classAccess), true);
});

test('teacher cannot manage photos for a class outside their assignments', async () => {
  const teacher = { id: 'teacher-out', role: 'teacher', schoolId: 'school-1' };
  assert.equal(await canManageStudentPhoto(teacher, 'class-a', classAccess), false);
});

test('school admin can manage photos for any class in their school', async () => {
  const admin = { id: 'admin-1', role: 'admin', membershipRole: 'school_admin', schoolId: 'school-1' };
  assert.equal(await canManageStudentPhoto(admin, 'class-a', classAccess), true);
});

test('parents cannot manage student photos even if a class access callback returns true', async () => {
  const parent = { id: 'parent-1', role: 'parent', isParent: true };
  assert.equal(await canManageStudentPhoto(parent, 'class-a', async () => true), false);
});
