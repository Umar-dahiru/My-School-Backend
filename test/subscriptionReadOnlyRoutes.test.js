import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createSubscriptionAccess } from '../src/middleware/tierAccess.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const FOREIGN_ID = '99999999-9999-4999-8999-999999999999';
const NOW = new Date('2027-01-30T00:00:00.000Z');
const WRITES = [
  ['post', '/api/students'], ['put', '/api/students/' + FOREIGN_ID], ['delete', '/api/students/' + FOREIGN_ID],
  ['post', '/api/students/import'], ['post', '/api/teachers'], ['put', '/api/teachers/' + FOREIGN_ID],
  ['patch', '/api/teachers/' + FOREIGN_ID + '/status'], ['delete', '/api/teachers/' + FOREIGN_ID],
  ['put', '/api/assessments/bulk'], ['put', '/api/results/draft'], ['post', '/api/results/submit'],
  ['post', '/api/results/review'], ['post', '/api/results/correct'],
  ['put', '/api/reports/class/' + FOREIGN_ID + '/development'],
  ['put', '/api/attendance/bulk'], ['post', '/api/attendance/requests'],
  ['patch', '/api/attendance/requests/' + FOREIGN_ID],
  ['put', '/api/term-attendance/sheet'], ['post', '/api/term-attendance/submit'],
  ['patch', '/api/term-attendance/review'], ['post', '/api/announcements'],
  ['delete', '/api/announcements/' + FOREIGN_ID], ['put', '/api/settings'],
];

async function start(role = 'admin') {
  const access = createSubscriptionAccess({
    currentTenantId: () => null,
    now: () => NOW,
    queryOne: async (_sql, params) => {
      assert.deepEqual(params, [SCHOOL_ID]);
      return {
        id: '22222222-2222-4222-8222-222222222222',
        status: 'active',
        tierCode: 'tier_3',
        endsAt: '2027-01-15T23:00:00.000Z',
        graceEndsAt: '2027-01-29T23:00:00.000Z',
        tierAvailabilityStatus: 'live',
      };
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: '33333333-3333-4333-8333-333333333333', role, schoolId: SCHOOL_ID }; next(); });
  app.use('/api', access.requireSubscriptionAccess(), access.requireTier(1));
  for (const [method, path] of WRITES) app[method](path, (_req, res) => res.json({ ok: true }));
  app.get('/api/subscription/access', (req, res) => res.json({ state: req.subscription.state, tierLevel: req.subscription.tierLevel }));
  app.get('/api/students', (_req, res) => res.json({ ok: true, data: [] }));
  app.get('/api/reports/class/:classId/data', (_req, res) => res.json({ ok: true, published: true }));
  app.get('/api/parent-links/requests', access.requireTier(2), (_req, res) => res.json({ ok: true }));
  app.get('/api/tier3-photo', access.requireTier(3), (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    async request(path, method = 'GET') {
      const response = await fetch('http://127.0.0.1:' + address.port + path, { method });
      return { status: response.status, body: await response.json() };
    },
    async close() { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); },
  };
}

test('every inventoried school write route returns stable HTTP 402 in read-only mode, never 500', async (t) => {
  const api = await start();
  t.after(() => api.close());
  for (const [method, path] of WRITES) {
    const result = await api.request(path, method.toUpperCase());
    assert.equal(result.status, 402, method.toUpperCase() + ' ' + path);
    assert.equal(result.body.code, 'SUBSCRIPTION_READ_ONLY', method.toUpperCase() + ' ' + path);
    assert.match(result.body.error, /read-only/i);
  }
});

test('read-only keeps Tier 1 viewing and published result data available', async (t) => {
  const api = await start();
  t.after(() => api.close());
  const access = await api.request('/api/subscription/access');
  assert.equal(access.status, 200);
  assert.equal(access.body.state, 'read_only');
  assert.equal((await api.request('/api/students')).status, 200);
  assert.equal((await api.request('/api/reports/class/' + FOREIGN_ID + '/data')).status, 200);
});

test('read-only pauses Tier 2 and Tier 3 feature reads with stable HTTP 402', async (t) => {
  const api = await start();
  t.after(() => api.close());
  const tier2 = await api.request('/api/parent-links/requests');
  const tier3 = await api.request('/api/tier3-photo');
  assert.equal(tier2.status, 402);
  assert.equal(tier2.body.code, 'SUBSCRIPTION_FEATURE_PAUSED');
  assert.equal(tier3.status, 402);
  assert.equal(tier3.body.code, 'SUBSCRIPTION_FEATURE_PAUSED');
});

test('teachers receive the school-admin instruction and no billing prices', async (t) => {
  const api = await start('teacher');
  t.after(() => api.close());
  const result = await api.request('/api/students', 'POST');
  assert.equal(result.status, 402);
  assert.equal(result.body.code, 'SUBSCRIPTION_READ_ONLY');
  assert.match(result.body.error, /ask your school admin/i);
  assert.doesNotMatch(result.body.error, /₦|N\\d/);
});

test('public QR verification and parent published-result routes are mounted before the school write gate', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const verificationMount = source.indexOf("app.use('/api/verify', reportVerificationRoutes)");
  const parentAuthMount = source.indexOf("app.use('/api/auth', parentAuthRoutes)");
  const subscriptionGate = source.indexOf("app.use('/api', authenticate, requireSchoolMembership, academicCoordinatorReadOnly, requireSubscriptionAccess, requireTier(1))");
  assert.ok(verificationMount >= 0 && verificationMount < subscriptionGate);
  assert.ok(parentAuthMount >= 0 && parentAuthMount < subscriptionGate);
  const verificationSource = await readFile(new URL('../src/routes/reportVerification.js', import.meta.url), 'utf8');
  assert.match(verificationSource, /report_card_verification_lookup/);
  assert.doesNotMatch(verificationSource, /requireSubscriptionAccess|resolveSubscriptionLifecycle/);
  const parentSource = await readFile(new URL('../src/routes/parentAuth.js', import.meta.url), 'utf8');
  for (const path of ["router.get('/parent-students/:studentId/results/periods'", "router.get('/parent-students/:studentId/results'"]) {
    const start = parentSource.indexOf(path);
    assert.ok(start >= 0, path + ' exists');
    const next = parentSource.indexOf('\n  router.', start + path.length);
    const route = parentSource.slice(start, next < 0 ? undefined : next);
    assert.match(route, /getApprovedParentChild/);
    assert.doesNotMatch(route, /assertParentTier2FeatureAvailable/);
  }
});
