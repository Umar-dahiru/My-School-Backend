import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FEATURE_TIER_LEVELS } from '../src/utils/featureAccess.js';
import { assertParentProfilePhotoEntitlement } from '../src/routes/parentAuth.js';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const tier3 = {
  status: 'active',
  tierCode: 'tier_3',
  tierAvailabilityStatus: 'in_development',
  endsAt: '2027-01-31T23:00:00.000Z',
};

test('profile pictures are classified as a Tier 3 entitlement', () => {
  assert.equal(FEATURE_TIER_LEVELS.profile_pictures, 3);
});

test('staff profile-photo routes are self-service only and enforce Tier 3', async () => {
  const source = await readFile(new URL('../src/routes/profilePhotos.js', import.meta.url), 'utf8');
  assert.match(source, /const requireProfilePictures = requireFeature\('profile_pictures'\)/);
  assert.equal((source.match(/requireProfilePictures/g) || []).length, 5);
  assert.match(source, /router\.get\('\/me'/);
  assert.match(source, /router\.post\('\/me'/);
  assert.match(source, /router\.delete\('\/me'/);
  assert.match(source, /router\.get\('\/:role\/:id'/);
  assert.doesNotMatch(source, /router\.(post|delete)\('\/:role\/:id'/);
});

test('Tier 3 school with parent-photo toggle on can upload', () => {
  assert.doesNotThrow(() => assertParentProfilePhotoEntitlement({
    subscription: tier3,
    allowUploads: true,
    requireUploadToggle: true,
    now: NOW,
  }));
});

test('Tier 3 school with parent-photo toggle off is denied upload with the school-setting message', () => {
  assert.throws(
    () => assertParentProfilePhotoEntitlement({
      subscription: tier3,
      allowUploads: false,
      requireUploadToggle: true,
      now: NOW,
    }),
    (error) => error.status === 403 && /school has disabled parent profile picture uploads/i.test(error.message)
  );
});

test('non-Tier 3 school with parent-photo toggle on is denied with a clear Tier 3 message', () => {
  assert.throws(
    () => assertParentProfilePhotoEntitlement({
      subscription: { status: 'active', tierCode: 'tier_2', tierAvailabilityStatus: 'live', endsAt: null },
      allowUploads: true,
      requireUploadToggle: true,
      now: NOW,
    }),
    (error) => error.status === 402 && /This feature is paused/i.test(error.message)
  );
});

test('Parent Portal photo viewing, upload and delete all enforce Tier 3', async () => {
  const source = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
  const getRoute = source.match(/router\.get\('\/parent-profile-photo',[\s\S]*?\n\}\);/);
  const postRoute = source.match(/router\.post\('\/parent-profile-photo',[\s\S]*?\n\}\);/);
  const deleteRoute = source.match(/router\.delete\('\/parent-profile-photo',[\s\S]*?\n\}\);/);
  assert.ok(getRoute && postRoute && deleteRoute);
  assert.match(getRoute[0], /assertParentProfilePhotoTier3\(input\.schoolId\)/);
  assert.match(postRoute[0], /assertParentProfilePhotoTier3\(input\.schoolId, \{ allowUploads: Boolean\(setting\?\.allowed\), requireUploadToggle: true \}\)/);
  assert.match(postRoute[0], /allow_parent_profile_photos/);
  assert.match(deleteRoute[0], /assertParentProfilePhotoTier3\(schoolId\)/);
  assert.doesNotMatch(deleteRoute[0], /allow_parent_profile_photos/);
});

test('Parent Portal upload continues to require the school setting and approved school link', async () => {
  const source = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
  assert.match(source, /select allow_parent_profile_photos as "allowed" from settings where school_id = \$1/);
  assert.match(source, /An approved parent link to this school is required/);
});


test('admins cannot upload or delete another staff member profile photo', async () => {
  const source = await readFile(new URL('../src/routes/profilePhotos.js', import.meta.url), 'utf8');
  assert.equal(source.includes("router.post('/:role/:id'"), false);
  assert.equal(source.includes("router.delete('/:role/:id'"), false);
  assert.equal(source.includes("router.post('/me'"), true);
  assert.equal(source.includes("router.delete('/me'"), true);
});


test('Tier 3 photo uploads are paused after the grace boundary without deleting the stored photo', () => {
  assert.throws(
    () => assertParentProfilePhotoEntitlement({
      subscription: {
        status: 'active', tierCode: 'tier_3', tierAvailabilityStatus: 'live',
        endsAt: '2026-12-01T23:00:00.000Z', graceEndsAt: '2026-12-15T23:00:00.000Z',
      },
      allowUploads: true,
      requireUploadToggle: true,
      now: NOW,
    }),
    (error) => error.status === 402 && error.publicCode === 'SUBSCRIPTION_FEATURE_PAUSED'
      && error.message === 'This feature is paused. Contact the school.'
  );
});

test('manual suspension pauses Tier 3 photo writes while preserving stored data', () => {
  assert.throws(
    () => assertParentProfilePhotoEntitlement({
      subscription: { ...tier3, adminSuspendedAt: '2026-12-20T00:00:00.000Z' },
      allowUploads: true,
      requireUploadToggle: true,
      now: NOW,
    }),
    (error) => error.status === 402 && error.publicCode === 'SUBSCRIPTION_FEATURE_PAUSED'
  );
});
