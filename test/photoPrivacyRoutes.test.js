import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('staff and parent profile-photo writes are self-only', async () => {
  const staff = await read('../src/routes/profilePhotos.js');
  const parents = await read('../src/routes/parentAuth.js');
  assert.match(staff, /router\\.post\\('\\/me'/);
  assert.match(staff, /router\\.delete\\('\\/me'/);
  assert.doesNotMatch(staff, /router\\.(post|delete)\\('\\/:role\\/:id'/);
  assert.match(parents, /router\\.post\\('\\/parent-profile-photo'/);
  assert.match(parents, /router\\.delete\\('\\/parent-profile-photo'/);
  assert.match(parents, /req\\.user\\.id/);
});

test('school student-photo writes are school-admin only; teacher access is read-only', async () => {
  const source = await read('../src/routes/students.js');
  assert.match(source, /router\\.post\\('\\/:id\\/photo', adminOnly, requireFeature/);
  assert.match(source, /router\\.delete\\('\\/:id\\/photo', adminOnly, requireFeature/);
  assert.match(source, /router\\.get\\('\\/:id\\/photo', requireFeature/);
});

test('parent student-photo routes require a parent session, an approved link and Tier 3 access', async () => {
  const source = await read('../src/routes/parentAuth.js');
  assert.match(source, /router\\.get\\('\\/parent-students'/);
  assert.match(source, /router\\.get\\('\\/parent-students\\/:studentId\\/photo', authenticate/);
  assert.match(source, /router\\.post\\('\\/parent-students\\/:studentId\\/photo', authenticate/);
  assert.match(source, /if \\(!req\\.user\\?\\.isParent\\)/);
  assert.match(source, /l\\.parent_id = \\$2 and l\\.student_id = \\$3 and l\\.status = 'approved'/);
  assert.match(source, /hasActiveFeature\\('student_passport_photos'\\)/);
  assert.doesNotMatch(source, /router\\.delete\\('\\/parent-students\\/:studentId\\/photo'/);
});

test('parent student-photo upload is add-only and logs the action', async () => {
  const source = await read('../src/routes/parentAuth.js');
  assert.match(source, /photo_path as "photoPath"/);
  assert.match(source, /Contact the school to change this photo/);
  assert.match(source, /Student passport photo added by parent/);
  assert.match(source, /saveStudentPhotoIfEmpty/);
});

test('all photo writes use the existing activity log and private adapters', async () => {
  const staff = await read('../src/routes/profilePhotos.js');
  const students = await read('../src/routes/students.js');
  const parents = await read('../src/routes/parentAuth.js');
  assert.match(staff, /logActivity/);
  assert.match(students, /logActivity/);
  assert.match(parents, /logActivity/);
  assert.match(staff, /currentProfilePhotoStorage/);
  assert.match(students, /currentStudentPhotoStorage/);
  assert.match(parents, /currentStudentPhotoStorage/);
});
