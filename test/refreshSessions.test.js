import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sessions = read('../src/utils/authSessions.js');
const auth = read('../src/routes/auth.js');
const parentAuth = read('../src/routes/parentAuth.js');
const db = read('../src/db.js');
const middleware = read('../src/middleware/auth.js');
const migration = read('../sql/migrations/20261225_nextech_refresh_sessions.sql');
const schoolClient = read('../../My-school-frontend/js/api.js');

test('access and refresh token lifetimes match the approved policy', () => {
  assert.match(sessions, /ACCESS_TOKEN_TTL = '15m'/);
  assert.match(sessions, /REFRESH_TOKEN_TTL_DAYS = 7/);
  assert.match(sessions, /expiresIn: ACCESS_TOKEN_TTL/);
});

test('refresh tokens are random, hashed at rest, rotated, and replay revokes the family', () => {
  assert.match(sessions, /randomBytes\(32\)\.toString\('base64url'\)/);
  assert.match(sessions, /createHash\('sha256'\)/);
  assert.match(sessions, /where token_hash = \$1\s+for update/i);
  assert.match(sessions, /replaced_by_hash/);
  assert.match(sessions, /status: 'reused'/);
  assert.match(sessions, /where family_id = \$1/);
});

test('all account login routes issue refresh sessions and the shared refresh endpoint validates account state', () => {
  assert.match(auth, /createRefreshSession\(\{\s*userId: account\.id,\s*schoolId: account\.school_id,\s*membershipId: account\.membership_id/);
  assert.match(auth, /createRefreshSession\(\{ userId: account\.id \}\)/);
  assert.match(parentAuth, /createRefreshSession\(\{ parentId: parent\.id \}\)/);
  assert.match(auth, /router\.post\('\/refresh'/);
  assert.match(auth, /membershipStatus === 'active'/);
  assert.match(auth, /platformStatus === 'active'/);
  assert.match(auth, /parent\.email_verified_at/);
});

test('logout and password changes revoke refresh sessions', () => {
  assert.match(auth, /router\.post\('\/logout'/);
  assert.match(auth, /update auth_refresh_sessions set revoked_at/);
  assert.match(parentAuth, /update auth_refresh_sessions set revoked_at/);
});

test('refresh-session RLS is forced and scoped to platform operations or the signed-in user', () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /app\.platform_auth/);
  assert.match(migration, /app\.user_id/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.auth_refresh_sessions TO nextech_worker/);
});

test('tenant request context sets the authenticated user ID for self-session revocation', () => {
  assert.match(db, /runWithTenantContext\(schoolId, callback, userId = null\)/);
  assert.match(db, /set_config\('app\.user_id', \$1, true\)/);
  assert.match(middleware, /\}, membership\.id\)/);
});

test('school API client sends refresh cookies and renews access tokens after 401', () => {
  assert.match(schoolClient, /credentials: 'include'/);
  assert.match(schoolClient, /X-Nextech-Refresh/);
  assert.match(schoolClient, /refreshAccessToken/);
  assert.match(schoolClient, /fetchWithSession/);
});
