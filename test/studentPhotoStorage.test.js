import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryStudentPhotoStorage,
  createR2StudentPhotoStorage,
  currentStudentPhotoStorage,
} from '../src/utils/studentPhotoStorage.js';
import { runWithWorkerBindings } from '../src/utils/cloudflareBindings.js';

test('memory adapter stores, reads and deletes bytes without R2', async () => {
  const storage = createMemoryStudentPhotoStorage();
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);

  await storage.put('school/student/photo.jpg', bytes, {
    httpMetadata: { contentType: 'image/jpeg' },
    customMetadata: { schoolId: 'school' },
  });

  assert.equal(storage.size(), 1);
  assert.equal(storage.has('school/student/photo.jpg'), true);

  const object = await storage.get('school/student/photo.jpg');
  assert.deepEqual(new Uint8Array(await object.arrayBuffer()), bytes);
  assert.equal(object.httpMetadata.contentType, 'image/jpeg');
  assert.equal(object.customMetadata.schoolId, 'school');

  await storage.delete('school/student/photo.jpg');
  assert.equal(await storage.get('school/student/photo.jpg'), null);
  assert.equal(storage.size(), 0);
});

test('R2 adapter delegates operations to the configured bucket', async () => {
  const calls = [];
  const bucket = {
    put: async (...args) => calls.push(['put', ...args]),
    get: async (key) => ({ key }),
    delete: async (key) => calls.push(['delete', key]),
  };
  const storage = createR2StudentPhotoStorage(bucket);
  await storage.put('photo.jpg', new Uint8Array([1]), {});
  assert.deepEqual(await storage.get('photo.jpg'), { key: 'photo.jpg' });
  await storage.delete('photo.jpg');
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'put');
  assert.deepEqual(calls[1], ['delete', 'photo.jpg']);
});

test('storage is unavailable when the Worker has no R2 binding', () => {
  assert.equal(currentStudentPhotoStorage({}), null);
  assert.equal(currentStudentPhotoStorage(null), null);
});

test('R2 adapter rejects an invalid bucket binding', () => {
  assert.throws(() => createR2StudentPhotoStorage({}), /valid Cloudflare R2 bucket/);
});

test('request-scoped memory binding can be selected by route code in tests', async () => {
  const memory = createMemoryStudentPhotoStorage();
  await runWithWorkerBindings({ STUDENT_PHOTOS: memory }, async () => {
    const storage = currentStudentPhotoStorage();
    await storage.put('school/student/photo.jpg', new Uint8Array([1, 2, 3]));
    assert.deepEqual(new Uint8Array(await (await storage.get('school/student/photo.jpg')).arrayBuffer()), new Uint8Array([1, 2, 3]));
  });
  assert.equal(memory.has('school/student/photo.jpg'), true);
  assert.equal(currentStudentPhotoStorage({}), null);
});
