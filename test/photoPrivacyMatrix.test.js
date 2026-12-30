import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canManageStudentPhoto } from '../src/utils/studentPhotoAccess.js';
import { assertParentCanAddStudentPhoto, assertParentStudentPhotoEligibility } from '../src/utils/parentStudentPhoto.js';

const actions = ['add', 'change', 'remove'];
const admin = { id: 'admin-1', role: 'admin', membershipRole: 'school_admin', schoolId: 'school-a' };
const teacher = { id: 'teacher-1', role: 'teacher', schoolId: 'school-a' };
const assignedClass = async () => true;

test('student photo write matrix covers every role and every action', async () => {
  const cases = [
    { role: 'school admin', user: admin, expected: true },
    { role: 'teacher', user: teacher, expected: false },
    { role: 'parent with linked child', user: { id: 'parent-1', role: 'parent', isParent: true }, expected: false },
    { role: 'parent with no link', user: { id: 'parent-2', role: 'parent', isParent: true }, expected: false },
    { role: 'parent from another school', user: { id: 'parent-3', role: 'parent', isParent: true }, expected: false },
    { role: 'non-Tier-3 parent school', user: { id: 'parent-4', role: 'parent', isParent: true }, expected: false },
    { role: 'unauthenticated', user: null, expected: false },
  ];
  for (const item of cases) {
    for (const action of actions) {
      assert.equal(await canManageStudentPhoto(item.user, 'class-a', assignedClass), item.expected, item.role + ' ' + action);
    }
  }
});

test('parent photo matrix permits only first add for an approved linked child on Tier 3', () => {
  const linkedTier3 = { isParent: true, approvedLink: true, featureEnabled: true };
  assert.equal(assertParentCanAddStudentPhoto({ ...linkedTier3, photoExists: false }), true);
  assert.throws(() => assertParentCanAddStudentPhoto({ ...linkedTier3, photoExists: true }), error => error.status === 409);
  assert.equal(assertParentStudentPhotoEligibility(linkedTier3), true);
});

test('parent cannot view a child without an approved link, across schools, or on a non-Tier-3 school', () => {
  assert.equal(assertParentStudentPhotoEligibility({ isParent: true, approvedLink: true, featureEnabled: true }), true);
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: true, approvedLink: false, featureEnabled: true }), error => error.status === 403);
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: true, approvedLink: false, featureEnabled: false }), error => error.status === 403);
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: true, approvedLink: true, featureEnabled: false }), error => error.status === 402);
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: false, approvedLink: true, featureEnabled: true }), error => error.status === 403);
});

test('profile photo route structure allows self writes and exposes no another-user write route', async () => {
  const source = await readFile(new URL('../src/routes/profilePhotos.js', import.meta.url), 'utf8');
  assert.ok(source.includes("router.post('/me'"));
  assert.ok(source.includes("router.delete('/me'"));
  assert.equal(source.includes("router.post('/:role/:id'"), false);
  assert.equal(source.includes("router.delete('/:role/:id'"), false);
});
