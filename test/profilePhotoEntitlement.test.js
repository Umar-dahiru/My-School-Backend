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
  endsAt: null,
};

test('profile pictures are classified as a Tier 3 entitlement', () => {
  assert.equal(FEATURE_TIER_LEVELS.profile_pictures, 3);
});

test('every school-staff profile-photo endpoint enforces the profile-pictures entitlement', async () => {
  const source = await readFile(new URL('../src/routes/profilePhotos.js', import.meta.url), 'utf8');
  assert.match(source, /const requireProfilePictures = requireFeature\('profile_pictures'\)/);
  assert.equal((source.match(/requireProfilePictures/g) || []).length, 4);
  for (const route of [
    /router\.get\('\/me', requireRole\('admin', 'teacher'\), requireProfilePictures,/,
    /router\.post\('\/me', requireRole\('admin', 'teacher'\), requireProfilePictures,/,
    /router\.delete\('\/me', requireRole\('admin', 'teacher'\), requireProfilePictures,/,
    /router\.get\('\/:role\/:id', requireRole\('admin', 'teacher'\), requireProfilePictures,/,
    /router\.post\('\/:role\/:id', adminOnly, requireProfilePictures,/,
    /router\.delete\('\/:role\/:id', adminOnly, requireProfilePictures,/,
  ]) {
    assert.match(source, route);
  }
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
    (error) => error.status === 402 && /require an active Tier 3 subscription/i.test(error.message)
  );
});

test('Parent Portal upload and delete enforce Tier 3, while viewing existing photos remains available', async () => {
  const source = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
  const getRoute = source.match(/router\.get\('\/parent-profile-photo',[\s\S]*?\n\}\);/);
  const postRoute = source.match(/router\.post\('\/parent-profile-photo',[\s\S]*?\n\}\);/);
  const deleteRoute = source.match(/router\.delete\('\/parent-profile-photo',[\s\S]*?\n\}\);/);
  assert.ok(getRoute && postRoute && deleteRoute);
  assert.doesNotMatch(getRoute[0], /assertParentProfilePhotoTier3/);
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
  assert.doesNotMatch(source, /router\\.(post|delete)\\('\\/:role\\/:id'/);
  assert.match(source, /router\\.post\\('\\/me'/);
  assert.match(source, /router\\.delete\\('\\/me'/);
});
