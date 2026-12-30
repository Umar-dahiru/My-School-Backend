import test from 'node:test';
import assert from 'node:assert/strict';
import { assertParentStudentPhotoEligibility, saveStudentPhotoIfEmpty } from '../src/utils/parentStudentPhoto.js';

function memoryStorage() {
  const files = new Map();
  return {
    files,
    async save({ path, bytes }) { files.set(path, bytes); },
    async delete(path) { files.delete(path); },
  };
}

test('only the first concurrent parent upload wins and the losing file is removed', async () => {
  const storage = memoryStorage();
  let photoPath = null;
  let updates = 0;
  const conditionalUpdate = async path => {
    updates += 1;
    await Promise.resolve();
    if (photoPath !== null) return null;
    photoPath = path;
    return { id: 'student-1' };
  };
  const [first, second] = await Promise.all([
    saveStudentPhotoIfEmpty({ storage, path: 'photo-a.jpg', bytes: new Uint8Array([1]), updatePhotoPath: () => conditionalUpdate('photo-a.jpg') }),
    saveStudentPhotoIfEmpty({ storage, path: 'photo-b.jpg', bytes: new Uint8Array([2]), updatePhotoPath: () => conditionalUpdate('photo-b.jpg') }),
  ]);
  assert.equal(updates, 2);
  assert.equal(Number(first) + Number(second), 1);
  assert.equal(storage.files.size, 1);
  assert.equal(storage.files.has(photoPath), true);
});

test('stored file is removed if the conditional database update fails', async () => {
  const storage = memoryStorage();
  await assert.rejects(() => saveStudentPhotoIfEmpty({
    storage,
    path: 'orphan.jpg',
    bytes: new Uint8Array([3]),
    updatePhotoPath: async () => { throw new Error('database unavailable'); },
  }), /database unavailable/);
  assert.equal(storage.files.size, 0);
});

test('a parent upload loses cleanly when a photo already exists', async () => {
  const storage = memoryStorage();
  const result = await saveStudentPhotoIfEmpty({
    storage,
    path: 'loser.jpg',
    bytes: new Uint8Array([4]),
    updatePhotoPath: async () => null,
  });
  assert.equal(result, false);
  assert.equal(storage.files.size, 0);
});

test('parent photo access rejects unauthenticated users, non-parents, unlinked and cross-school parents, and non-Tier-3 schools', () => {
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: false, approvedLink: false, featureEnabled: false }), { status: 403 });
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: true, approvedLink: false, featureEnabled: true }), { status: 403 });
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: true, approvedLink: false, featureEnabled: false }), { status: 403 });
  assert.throws(() => assertParentStudentPhotoEligibility({ isParent: true, approvedLink: true, featureEnabled: false }), { status: 402 });
  assert.equal(assertParentStudentPhotoEligibility({ isParent: true, approvedLink: true, featureEnabled: true }), true);
});
