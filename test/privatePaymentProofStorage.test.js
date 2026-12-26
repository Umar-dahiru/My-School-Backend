import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessPaymentProof, createKvPrivateFileStorage, currentPrivateFileStorage, paymentProofStorageKey,
} from '../src/utils/studentPhotoStorage.js';
import { runWithWorkerBindings } from '../src/utils/cloudflareBindings.js';

const schoolId = '11111111-1111-4111-8111-111111111111';
const uploaderId = '22222222-2222-4222-8222-222222222222';
const proofId = '33333333-3333-4333-8333-333333333333';

function makeNamespace() {
  const values = new Map();
  return {
    values,
    async put(key, value, options) { values.set(key, { value: new Uint8Array(value), metadata: options.metadata }); },
    async getWithMetadata(key, options) {
      assert.equal(options.type, 'arrayBuffer');
      assert.equal(options.cacheTtl, 30);
      const stored = values.get(key);
      return stored ? { value: stored.value.slice().buffer, metadata: stored.metadata } : { value: null, metadata: null };
    },
    async get(key, options) {
      assert.equal(options.type, 'arrayBuffer');
      const stored = values.get(key);
      return stored ? stored.value.slice().buffer : null;
    },
    async delete(key) { values.delete(key); },
  };
}

test('payment proof keys are private school/uploader scoped KV keys, not URLs', () => {
  const key = paymentProofStorageKey({ schoolId, uploaderId, proofId });
  assert.equal(key, 'payment-proofs/' + schoolId + '/' + uploaderId + '/' + proofId);
  assert.equal(key.startsWith('http://') || key.startsWith('https://'), false);
  assert.throws(() => paymentProofStorageKey({ schoolId: '../public', uploaderId, proofId }), /must be a UUID/);
});

test('existing KV adapter stores and serves private PDF bytes with content type metadata', async () => {
  const namespace = makeNamespace();
  const storage = createKvPrivateFileStorage(namespace);
  const key = paymentProofStorageKey({ schoolId, uploaderId, proofId });
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
  assert.equal(await storage.save({ path: key, bytes, contentType: 'application/pdf' }), key);
  const stored = await storage.get(key);
  assert.deepEqual([...stored.bytes], [...bytes]);
  assert.equal(stored.contentType, 'application/pdf');
  assert.equal(namespace.values.get(key).metadata.contentType, 'application/pdf');
  await storage.delete(key);
  assert.equal(await storage.get(key), null);
});

test('private KV adapter rejects public, traversal and unsupported content paths', async () => {
  const storage = createKvPrivateFileStorage(makeNamespace());
  const bytes = new Uint8Array([1, 2, 3]);
  await assert.rejects(storage.save({ path: 'https://public.example/proof.pdf', bytes, contentType: 'application/pdf' }), /safe private KV key/);
  await assert.rejects(storage.save({ path: 'payment-proofs/../proof.pdf', bytes, contentType: 'application/pdf' }), /safe private KV key/);
  await assert.rejects(storage.save({ path: 'payment-proofs/x/y/z', bytes, contentType: 'text/html' }), /Unsupported private file content type/);
});

test('only the uploader or an admin in the same school can access a payment proof', () => {
  assert.equal(canAccessPaymentProof({ id: uploaderId, schoolId, role: 'teacher' }, schoolId, uploaderId), true);
  assert.equal(canAccessPaymentProof({ id: '44444444-4444-4444-8444-444444444444', schoolId, role: 'admin' }, schoolId, uploaderId), true);
  assert.equal(canAccessPaymentProof({ id: '44444444-4444-4444-8444-444444444444', schoolId, role: 'teacher' }, schoolId, uploaderId), false);
  assert.equal(canAccessPaymentProof({ id: uploaderId, schoolId: '55555555-5555-4555-8555-555555555555', role: 'teacher' }, schoolId, uploaderId), false);
  assert.equal(canAccessPaymentProof({ id: uploaderId, role: 'platform_admin', isPlatformAdmin: true }, schoolId, uploaderId), false);
});

test('private proof storage reuses the existing STUDENT_PHOTOS KV binding', async () => {
  const namespace = makeNamespace();
  await runWithWorkerBindings({ STUDENT_PHOTOS: namespace }, async () => {
    assert.ok(currentPrivateFileStorage());
    const key = paymentProofStorageKey({ schoolId, uploaderId, proofId });
    await currentPrivateFileStorage().save({ path: key, bytes: new Uint8Array([1]), contentType: 'image/png' });
    assert.deepEqual([...((await currentPrivateFileStorage().get(key)).bytes)], [1]);
  });
  assert.equal(currentPrivateFileStorage({}), null);
});
