import test from 'node:test';
import assert from 'node:assert/strict';
import { createKvStudentPhotoStorage } from './studentPhotoStorage.js';

test('KV student photo adapter saves, reads and deletes JPEG bytes by path', async () => {
  const values = new Map();
  const namespace = {
    async put(key, value, options) {
      values.set(key, {
        bytes: new Uint8Array(value),
        metadata: options.metadata,
      });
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

  const storage = createKvStudentPhotoStorage(namespace);
  const path = 'photos/school12/student345.jpg';
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]);

  assert.equal(await storage.save({ path, bytes }), path);
  assert.deepEqual([...await storage.get(path)], [...bytes]);
  assert.deepEqual(values.get(path).metadata, { contentType: 'image/jpeg' });

  await storage.delete(path);
  assert.equal(await storage.get(path), null);
});

test('KV student photo adapter requires a valid namespace binding', () => {
  assert.throws(() => createKvStudentPhotoStorage(null), /Workers KV namespace/);
});
