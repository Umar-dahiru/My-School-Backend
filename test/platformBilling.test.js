import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPlatformBillingRouter } from '../src/routes/platformBilling.js';
import { errorHandler } from '../src/middleware/errors.js';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';

async function serve(user, transaction = async () => ({ confirmed: true })) {
  let transactionCalls = 0;
  const router = createPlatformBillingRouter({
    query: async () => ({ rows: [], rowCount: 0 }),
    transaction: async (callback) => {
      transactionCalls += 1;
      return transaction(callback);
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use(router);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    get transactionCalls() { return transactionCalls; },
    async confirm() {
      const response = await fetch('http://127.0.0.1:' + address.port + '/payments/' + PAYMENT_ID + '/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: 'Bank transfer checked' }),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

for (const [label, user] of [
  ['teacher', { id: '22222222-2222-4222-8222-222222222222', role: 'teacher', isPlatformAdmin: false }],
  ['parent', { id: '33333333-3333-4333-8333-333333333333', role: 'parent', isParent: true, isPlatformAdmin: false }],
  ['school admin', { id: '44444444-4444-4444-8444-444444444444', role: 'admin', isPlatformAdmin: false }],
]) {
  test(label + ' cannot confirm a school subscription payment', async (t) => {
    const api = await serve(user);
    t.after(() => api.close());
    const response = await api.confirm();
    assert.equal(response.status, 403);
    assert.equal(api.transactionCalls, 0, 'unauthorized callers must not enter the payment transaction');
  });
}

test('only a platform admin reaches the payment confirmation transaction', async (t) => {
  const api = await serve({
    id: '55555555-5555-4555-8555-555555555555',
    role: 'platform_admin',
    isPlatformAdmin: true,
  });
  t.after(() => api.close());
  const response = await api.confirm();
  assert.equal(response.status, 200);
  assert.equal(api.transactionCalls, 1);
  assert.deepEqual(response.body, { confirmed: true });
});


test('an unavailable subscription tier cannot be activated by payment confirmation', async (t) => {
  const api = await serve({
    id: '55555555-5555-4555-8555-555555555555',
    role: 'platform_admin',
    isPlatformAdmin: true,
  }, async (callback) => callback({
    query: async () => ({
      rows: [{
        id: PAYMENT_ID,
        status: 'pending_review',
        period_end_date: '2027-05-12',
        tier_availability_status: 'coming_soon',
        is_available: false,
      }],
      rowCount: 1,
    }),
  }));
  t.after(() => api.close());
  const response = await api.confirm();
  assert.equal(response.status, 409);
  assert.match(response.body.error, /tier is not currently available/i);
  assert.equal(api.transactionCalls, 1);
});
