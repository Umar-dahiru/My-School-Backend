/**
 * Student passport photo storage.
 * Routes depend only on this adapter; KV is accessed in this file alone.
 */
import { currentWorkerBindings } from './cloudflareBindings.js';

export function createKvStudentPhotoStorage(namespace) {
  if (!namespace || typeof namespace.put !== 'function' ||
      typeof namespace.get !== 'function' || typeof namespace.delete !== 'function') {
    throw new TypeError('A valid Workers KV namespace binding is required.');
  }

  return {
    async save(photo) {
      if (!photo?.path || !(photo.bytes instanceof Uint8Array)) {
        throw new TypeError('Photo save requires a path and JPEG bytes.');
      }
      const bytes = photo.bytes.buffer.slice(
        photo.bytes.byteOffset,
        photo.bytes.byteOffset + photo.bytes.byteLength,
      );
      await namespace.put(photo.path, bytes, {
        metadata: { contentType: 'image/jpeg' },
      });
      return photo.path;
    },

    async get(path) {
      const value = await namespace.get(path, {
        type: 'arrayBuffer',
        cacheTtl: 30,
      });
      return value ? new Uint8Array(value) : null;
    },

    delete(path) {
      return namespace.delete(path);
    },
  };
}

export function currentStudentPhotoStorage(bindings = currentWorkerBindings()) {
  const namespace = bindings?.STUDENT_PHOTOS;
  return namespace ? createKvStudentPhotoStorage(namespace) : null;
}
