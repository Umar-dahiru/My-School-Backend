import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertNotActivePlatformAdmin, assertNoSchoolMembership } from '../src/utils/membership.js';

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

test('school login and existing school tokens reject active platform identities', () => {
  const login = readFileSync(new URL('../src/routes/auth.js', import.meta.url), 'utf8');
  const middleware = readFileSync(new URL('../src/middleware/auth.js', import.meta.url), 'utf8');
  for (const source of [login, middleware]) {
    assert.match(source, /not exists \([\s\S]*from platform_admins pa[\s\S]*pa\.status = 'active'/);
  }
});

test('platform administrator bootstrap rejects users who still have school memberships', async () => {
  await assert.rejects(
    () => assertNoSchoolMembership({
      async query(sql, params) {
        assert.match(sql, /from school_memberships/);
        assert.deepEqual(params, ['school-user']);
        return { rowCount: 1, rows: [{ id: 'membership-id' }] };
      },
    }, 'school-user'),
    /Remove all school memberships/
  );
});

test('platform administrator bootstrap requires explicit opt-in and tenant schema checks', () => {
  const source = readFileSync(new URL('../src/scripts/grantPlatformAdmin.js', import.meta.url), 'utf8');
  const env = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.match(source, /ALLOW_PLATFORM_ADMIN_BOOTSTRAP !== 'true'/);
  assert.match(source, /to_regclass\('public\.schools'\)/);
  assert.match(source, /assertNoSchoolMembership\(client, existing\.id\)/);
  assert.match(source, /limit 1\s+for update/i);
  assert.match(source, /PLATFORM_ADMIN_BOOTSTRAP_PASSWORD/);
  assert.match(source, /bcrypt\.hash\(password, 12\)/);
  assert.match(source, /insert into users \(role, name, email, password_hash, status\)/);
  assert.match(env, /ALLOW_PLATFORM_ADMIN_BOOTSTRAP=false/);
  assert.match(env, /PLATFORM_ADMIN_BOOTSTRAP_PASSWORD=/);
});
