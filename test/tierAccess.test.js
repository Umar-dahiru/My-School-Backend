import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createSubscriptionAccess, resolveSubscriptionAccess } from '../src/middleware/tierAccess.js';
import { errorHandler } from '../src/middleware/errors.js';
import { isParentLinkVisibleForSubscription } from '../src/routes/parentAuth.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SCHOOL_ID = '99999999-9999-4999-8999-999999999999';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FUTURE_END = '2027-01-31T23:00:00.000Z';

async function start(subscription, method = 'GET', path = '/tier1', queryOneOverride = null) {
  const calls = [];
  const access = createSubscriptionAccess({
    currentTenantId: () => null,
    now: () => NOW,
    queryOne: async (sql, params) => {
      calls.push(params);
      if (queryOneOverride) return queryOneOverride(sql, params);
      return subscription ? { ...subscription, tierAvailabilityStatus: subscription.tierAvailabilityStatus || (subscription.tierCode === 'tier_3' ? 'in_development' : 'live') } : null;
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: '22222222-2222-4222-8222-222222222222', schoolId: SCHOOL_ID, role: 'admin' };
    next();
  });
  app.use(access.requireSubscriptionAccess());
  app.get('/tier1', access.requireTier(1), (_req, res) => res.json({ ok: true }));
  app.post('/tier1', access.requireTier(1), (_req, res) => res.json({ ok: true }));
  app.get('/tier2', access.requireTier(2), (_req, res) => res.json({ ok: true }));
  app.post('/tier2', access.requireTier(2), (_req, res) => res.json({ ok: true }));
  app.get('/tier3', access.requireTier(3), (_req, res) => res.json({ ok: true }));
  app.get('/billing/tiers', (_req, res) => res.json({ available: true }));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    calls,
    async request(url = path, verb = method) {
      const response = await fetch(`http://127.0.0.1:${address.port}${url}`, { method: verb });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

test('missing subscription tables fail closed with a retryable 503', async (t) => {
  const api = await start(null, 'GET', '/tier1', async () => {
    const error = new Error('relation "school_subscriptions" does not exist');
    error.code = '42P01';
    error.table = 'school_subscriptions';
    throw error;
  });
  t.after(() => api.close());
  const response = await api.request('/tier1', 'GET');
  assert.equal(response.status, 503);
  assert.match(response.body.error, /subscription service is temporarily unavailable/i);
});

test('trial subscription grants Tier 2 access for reads and writes before expiry', async (t) => {
  const api = await start({
    status: 'trial', tierCode: 'tier_2',
    trialEndsAt: '2026-12-20T12:00:00.000Z',
  });
  t.after(() => api.close());
  const response = await api.request('/tier2', 'POST');
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
});

test('Tier 1 subscription cannot access Tier 2 routes', async (t) => {
  const api = await start({ status: 'active', tierCode: 'tier_1', endsAt: FUTURE_END });
  t.after(() => api.close());
  const response = await api.request('/tier2', 'GET');
  assert.equal(response.status, 402);
  assert.match(response.body.error, /not included in the current school plan/i);
});

test('grace period permits reads and writes for all fourteen days', async (t) => {
  const subscription = {
    status: 'active', tierCode: 'tier_2',
    endsAt: '2026-12-13T12:00:00.000Z',
    graceEndsAt: '2026-12-27T12:00:00.000Z',
  };
  const readApi = await start(subscription, 'GET', '/tier2');
  t.after(() => readApi.close());
  assert.equal((await readApi.request('/tier2', 'GET')).status, 200);

  const writeApi = await start(subscription, 'POST', '/tier2');
  t.after(() => writeApi.close());
  const response = await writeApi.request('/tier2', 'POST');
  assert.equal(response.status, 200);
});

test('expired trial receives a full fourteen-day grace period before read-only', async (t) => {
  const graceApi = await start({
    status: 'trial', tierCode: 'tier_2',
    trialEndsAt: '2026-12-13T12:00:00.000Z',
  });
  t.after(() => graceApi.close());
  assert.equal((await graceApi.request('/tier1', 'POST')).status, 200);
  const readOnlyApi = await start({
    status: 'trial', tierCode: 'tier_2',
    trialEndsAt: '2026-11-20T12:00:00.000Z',
  });
  t.after(() => readOnlyApi.close());
  const read = await readOnlyApi.request('/tier1', 'GET');
  assert.equal(read.status, 200, 'read-only must preserve school data viewing');
  const write = await readOnlyApi.request('/tier1', 'POST');
  assert.equal(write.status, 402);
  assert.equal(write.body.code, 'SUBSCRIPTION_READ_ONLY');
});

test('billing catalogue remains accessible when no subscription exists', async (t) => {
  const api = await start(null);
  t.after(() => api.close());
  const response = await api.request('/billing/tiers', 'GET');
  assert.equal(response.status, 200);
});

test('Tier 2 cannot access Tier 3 routes and receives an upgrade message', async (t) => {
  const api = await start({ status: 'active', tierCode: 'tier_2', endsAt: FUTURE_END });
  t.after(() => api.close());
  const response = await api.request('/tier3', 'GET');
  assert.equal(response.status, 402);
  assert.match(response.body.error, /not included in the current school plan/i);
});

test('Tier 3 in development grants Tier 3 route access', async (t) => {
  const api = await start({ status: 'active', tierCode: 'tier_3', tierAvailabilityStatus: 'in_development', endsAt: FUTURE_END });
  t.after(() => api.close());
  const response = await api.request('/tier3', 'GET');
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
});

test('Tier 3 routes remain closed while lifecycle status is coming soon', async (t) => {
  const api = await start({ status: 'active', tierCode: 'tier_3', tierAvailabilityStatus: 'coming_soon', endsAt: FUTURE_END });
  t.after(() => api.close());
  const response = await api.request('/tier3', 'GET');
  assert.equal(response.status, 402);
  assert.match(response.body.error, /not available on the current plan/i);
});

test('subscription lookup uses the authenticated school ID, not a request parameter', async (t) => {
  const api = await start({ status: 'active', tierCode: 'tier_1', endsAt: FUTURE_END });
  t.after(() => api.close());
  await api.request('/tier1?schoolId=' + OTHER_SCHOOL_ID, 'GET');
  assert.deepEqual(api.calls[0], [SCHOOL_ID]);
});

test('subscription state resolver marks an expired active term as grace when grace remains', () => {
  const access = resolveSubscriptionAccess({
    status: 'active', tierCode: 'tier_1',
    endsAt: '2026-12-13T12:00:00.000Z',
    graceEndsAt: '2026-12-27T12:00:00.000Z',
  }, NOW);
  assert.equal(access.state, 'grace');
  assert.equal(access.writeAllowed, true);
});


test('parent school links remain visible during grace after an active term expires', () => {
  const visible = isParentLinkVisibleForSubscription({
    status: 'active', tierCode: 'tier_2',
    endsAt: '2026-12-13T12:00:00.000Z',
    graceEndsAt: '2026-12-20T12:00:00.000Z',
  }, NOW);
  assert.equal(visible, true);
});

test('parent school links remain visible in read-only but are hidden on an active Tier 1 plan', () => {
  assert.equal(isParentLinkVisibleForSubscription({
    status: 'active', tierCode: 'tier_2',
    endsAt: '2026-12-10T12:00:00.000Z',
    graceEndsAt: '2026-12-13T12:00:00.000Z',
  }, NOW), true);
  assert.equal(isParentLinkVisibleForSubscription({
    status: 'active', tierCode: 'tier_1', endsAt: FUTURE_END,
  }, NOW), false);
});


test('parent school links remain visible when an administrator has suspended a Tier 1 school', () => {
  assert.equal(isParentLinkVisibleForSubscription({
    status: 'active',
    tierCode: 'tier_1',
    adminSuspendedAt: '2026-12-01T10:00:00.000Z',
  }, NOW), true);
});

test('parent school links are hidden when no subscription exists', () => {
  assert.equal(isParentLinkVisibleForSubscription(null, NOW), false);
});

test('Tier 1 trial does not inherit Tier 2 access', () => {
  const access = resolveSubscriptionAccess({
    status: 'trial', tierCode: 'tier_1',
    trialEndsAt: '2026-12-20T12:00:00.000Z',
  }, NOW);
  assert.equal(access.state, 'trial');
  assert.equal(access.tierLevel, 1);
  assert.equal(isParentLinkVisibleForSubscription({
    status: 'trial', tierCode: 'tier_1',
    trialEndsAt: '2026-12-20T12:00:00.000Z',
  }, NOW), false);
});
