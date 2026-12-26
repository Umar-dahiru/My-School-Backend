/**
 * Private file storage for student photos and approved private file workflows.
 * All KV access stays in this adapter; values are returned as bytes, never URLs.
 */
import { currentWorkerBindings } from './cloudflareBindings.js';

const PRIVATE_FILE_CONTENT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertPrivateFilePath(path) {
  const key = String(path || '').trim();
  if (!key || /^[a-z][a-z0-9+.-]*:/i.test(key) || key.startsWith('/') || key.includes('..') || key.includes('\\') || key.includes('?') || key.includes('#')) {
    throw new TypeError('A safe private KV key is required.');
  }
  return key;
}

export function paymentProofStorageKey({ schoolId, uploaderId, proofId }) {
  for (const [label, value] of [['schoolId', schoolId], ['uploaderId', uploaderId], ['proofId', proofId]]) {
    if (!UUID_PATTERN.test(String(value || ''))) throw new TypeError('Payment proof ' + label + ' must be a UUID.');
  }
  return 'payment-proofs/' + schoolId + '/' + uploaderId + '/' + proofId;
}

export function canAccessPaymentProof(user, schoolId, uploaderId) {
  if (!user?.id || !user?.schoolId || user.schoolId !== schoolId) return false;
  return user.role === 'admin' || user.membershipRole === 'school_admin' || user.id === uploaderId;
}

export function createKvPrivateFileStorage(namespace) {
  if (!namespace || typeof namespace.put !== 'function' || typeof namespace.get !== 'function' || typeof namespace.delete !== 'function') {
    throw new TypeError('A valid Workers KV namespace binding is required.');
  }
  return {
    async save(file) {
      const path = assertPrivateFilePath(file?.path);
      if (!(file?.bytes instanceof Uint8Array)) throw new TypeError('Private file save requires bytes.');
      const contentType = String(file.contentType || '').toLowerCase();
      if (!PRIVATE_FILE_CONTENT_TYPES.has(contentType)) throw new TypeError('Unsupported private file content type.');
      const bytes = file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength);
      await namespace.put(path, bytes, { metadata: { contentType } });
      return path;
    },
    async get(path) {
      const key = assertPrivateFilePath(path);
      const stored = typeof namespace.getWithMetadata === 'function'
        ? await namespace.getWithMetadata(key, { type: 'arrayBuffer', cacheTtl: 30 })
        : { value: await namespace.get(key, { type: 'arrayBuffer', cacheTtl: 30 }), metadata: null };
      if (!stored?.value) return null;
      return { bytes: new Uint8Array(stored.value), contentType: stored.metadata?.contentType || 'application/octet-stream' };
    },
    delete(path) {
      return namespace.delete(assertPrivateFilePath(path));
    },
  };
}

export function createKvStudentPhotoStorage(namespace) {
  const privateStorage = createKvPrivateFileStorage(namespace);
  return {
    save(photo) {
      if (!photo?.path || !(photo.bytes instanceof Uint8Array)) throw new TypeError('Photo save requires a path and JPEG bytes.');
      return privateStorage.save({ path: photo.path, bytes: photo.bytes, contentType: 'image/jpeg' });
    },
    async get(path) {
      const stored = await privateStorage.get(path);
      return stored?.bytes || null;
    },
    delete(path) {
      return privateStorage.delete(path);
    },
  };
}

export function currentPrivateFileStorage(bindings = currentWorkerBindings()) {
  const namespace = bindings?.STUDENT_PHOTOS;
  return namespace ? createKvPrivateFileStorage(namespace) : null;
}

export function currentStudentPhotoStorage(bindings = currentWorkerBindings()) {
  const namespace = bindings?.STUDENT_PHOTOS;
  return namespace ? createKvStudentPhotoStorage(namespace) : null;
}
