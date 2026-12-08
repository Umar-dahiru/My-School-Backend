import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertNotActivePlatformAdmin } from '../src/utils/membership.js';

test('school membership guard permits a regular global identity', async () => {
  let received;
  await assert.doesNotReject(() => assertNotActivePlatformAdmin({
    async query(sql, params) {
      received = { sql, params };
      return { rowCount: 0, rows: [] };
    },
  }, 'user-regular'));
  assert.match(received.sql, /from platform_admins/);
  assert.deepEqual(received.params, ['user-regular']);
});

test('school membership guard rejects an active platform administrator', async () => {
  await assert.rejects(
    () => assertNotActivePlatformAdmin({
      async query() { return { rowCount: 1, rows: [{ user_id: 'platform-user' }] }; },
    }, 'platform-user'),
    /cannot also be assigned a school membership/
  );
});

test('school administrator and teacher creation both apply the global-role guard', () => {
  for (const path of ['../src/routes/admins.js', '../src/routes/teachers.js']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /assertNotActivePlatformAdmin/);
  }
});
