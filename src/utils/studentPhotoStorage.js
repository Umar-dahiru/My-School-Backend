import { currentWorkerBindings } from './cloudflareBindings.js';

/**
 * Keep photo persistence independent of Cloudflare so route behaviour can be
 * tested without enabling R2 or creating a bucket.
 */
export function createR2StudentPhotoStorage(bucket) {
  if (!bucket || typeof bucket.put !== 'function' || typeof bucket.get !== 'function' || typeof bucket.delete !== 'function') {
    throw new TypeError('A valid Cloudflare R2 bucket binding is required.');
  }
  return {
    put: (key, bytes, options) => bucket.put(key, bytes, options),
    get: (key) => bucket.get(key),
    delete: (key) => bucket.delete(key),
  };
}

/**
 * In-memory adapter for automated tests only. It is never selected by the
 * Worker runtime and does not persist data between test processes.
 */
export function createMemoryStudentPhotoStorage() {
  const objects = new Map();
  return {
    async put(key, bytes, options = {}) {
      objects.set(key, {
        bytes: Uint8Array.from(bytes),
        httpMetadata: options.httpMetadata || {},
        customMetadata: options.customMetadata || {},
      });
      return { key };
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      const bytes = Uint8Array.from(object.bytes);
      return {
        key,
        size: bytes.byteLength,
        httpMetadata: { ...object.httpMetadata },
        customMetadata: { ...object.customMetadata },
        async arrayBuffer() {
          return bytes.slice().buffer;
        },
      };
    },
    async delete(key) {
      objects.delete(key);
    },
    // Test-only inspection helpers.
    has(key) {
      return objects.has(key);
    },
    size() {
      return objects.size;
    },
  };
}

/** Return null until the Worker is configured with the private R2 binding. */
export function currentStudentPhotoStorage(bindings = currentWorkerBindings()) {
  const bucket = bindings?.STUDENT_PHOTOS;
  return bucket ? createR2StudentPhotoStorage(bucket) : null;
}
