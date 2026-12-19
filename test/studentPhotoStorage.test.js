import test from 'node:test';
import assert from 'node:assert/strict';
import { createKvStudentPhotoStorage, currentStudentPhotoStorage } from '../src/utils/studentPhotoStorage.js';
import { runWithWorkerBindings } from '../src/utils/cloudflareBindings.js';

function makeNamespace() {
  const values = new Map();
  return {
    values,
    async put(key, value, options) {
      values.set(key, { bytes: new Uint8Array(value), metadata: options.metadata });
    },
    async get(key, options) {
      assert.equal(options.type, 'arrayBuffer');
      assert.equal(options.cacheTtl, 30);
      const item = values.get(key);
      return item ? item.bytes.slice().buffer : null;
    },
    async delete(key) {
      values.delete(key);
    },
  };
}

test('KV photo adapter saves, reads, overwrites and deletes JPEG bytes', async () => {
  const namespace = makeNamespace();
  const storage = createKvStudentPhotoStorage(namespace);
  const path = 'photos/school12/student345.jpg';
  const first = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
  const replacement = new Uint8Array([0xff, 0xd8, 0xff, 0x02]);

  assert.equal(await storage.save({ path, bytes: first }), path);
  assert.deepEqual([...await storage.get(path)], [...first]);
  assert.deepEqual(namespace.values.get(path).metadata, { contentType: 'image/jpeg' });

  await storage.save({ path, bytes: replacement });
  assert.deepEqual([...await storage.get(path)], [...replacement]);
  assert.equal(namespace.values.size, 1);

  await storage.delete(path);
  assert.equal(await storage.get(path), null);
});

test('KV photo adapter rejects an invalid namespace binding', () => {
  assert.throws(() => createKvStudentPhotoStorage(null), /Workers KV namespace/);
});

test('request-scoped Worker binding selects the KV namespace', async () => {
  const namespace = makeNamespace();
  await runWithWorkerBindings({ STUDENT_PHOTOS: namespace }, async () => {
    const storage = currentStudentPhotoStorage();
    await storage.save({ path: 'photos/school12/student345.jpg', bytes: new Uint8Array([1, 2, 3]) });
    assert.deepEqual([...await storage.get('photos/school12/student345.jpg')], [1, 2, 3]);
  });
  assert.equal(currentStudentPhotoStorage({}), null);
});
