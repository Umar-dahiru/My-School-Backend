import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FEATURE_TIER_LEVELS } from '../src/utils/featureAccess.js';

test('profile pictures are classified as a Tier 3 entitlement', () => {
  assert.equal(FEATURE_TIER_LEVELS.profile_pictures, 3);
});

test('every school-staff profile-photo endpoint enforces the profile-pictures entitlement', async () => {
  const source = await readFile(new URL('../src/routes/profilePhotos.js', import.meta.url), 'utf8');
  assert.match(source, /const requireProfilePictures = requireFeature\('profile_pictures'\)/);
  assert.equal((source.match(/requireProfilePictures/g) || []).length, 7);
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

test('Parent Portal self-service photo uploads retain the school setting check', async () => {
  const source = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
  assert.match(source, /select allow_parent_profile_photos as "allowed" from settings where school_id = \$1/);
  assert.match(source, /if \(!setting\?\.allowed\) throw httpError\(403, 'This school has disabled parent profile picture uploads\.'/);
  assert.doesNotMatch(source, /requireFeature\('profile_pictures'\)/);
});
