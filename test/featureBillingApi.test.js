import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createSchoolFeaturesRouter } from '../src/routes/schoolFeatures.js';
import { createPlatformRouter } from '../src/routes/platform.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '55555555-5555-4555-8555-555555555555';
const ADMIN = { id: '22222222-2222-4222-8222-222222222222', role: 'admin', schoolId: SCHOOL_ID, isPlatformAdmin: true };

async function startApi(t) {
  const calls = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = ADMIN; next(); });
  const forbiddenDatabase = {
    async query() { calls.push('query'); throw new Error('Legacy billing database access must not occur.'); },
    async queryOne() { calls.push('queryOne'); throw new Error('Legacy billing database access must not occur.'); },
    async transaction() { calls.push('transaction'); throw new Error('Legacy billing database access must not occur.'); },
    currentTenantId: () => SCHOOL_ID,
  };
  app.use('/api/school-features', createSchoolFeaturesRouter(forbiddenDatabase));
  app.use('/api/platform', createPlatformRouter(forbiddenDatabase));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return {
    calls,
    async request(path, method = 'GET', body) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

test('school-side legacy feature ordering is retired without touching historical records', async (t) => {
  const api = await startApi(t);
  const response = await api.request('/api/school-features/orders/current', 'PUT', {
    academicYear: '2026/2027', term: 'First Term', featureIds: [],
  });
  assert.equal(response.status, 410);
  assert.match(response.body.error, /per-feature billing has been retired/i);
  assert.deepEqual(api.calls, []);
});

test('legacy feature payment submission is retired', async (t) => {
  const api = await startApi(t);
  const response = await api.request(`/api/school-features/orders/${ORDER_ID}/submit-payment`, 'POST', {
    paymentReference: 'BANK-REF-001', amountPaid: 1000,
  });
  assert.equal(response.status, 410);
  assert.deepEqual(api.calls, []);
});

test('Platform Admin legacy feature catalogue and payment review APIs are retired', async (t) => {
  const api = await startApi(t);
  const catalogue = await api.request('/api/platform/features');
  const orders = await api.request(`/api/platform/schools/${SCHOOL_ID}/feature-orders`);
  const decision = await api.request(`/api/platform/schools/${SCHOOL_ID}/feature-orders/${ORDER_ID}/decision`, 'POST', { decision: 'approve' });
  assert.equal(catalogue.status, 410);
  assert.equal(orders.status, 410);
  assert.equal(decision.status, 410);
  assert.deepEqual(api.calls, []);
});
