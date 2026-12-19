import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPublicFeaturesRouter } from '../src/routes/publicFeatures.js';
import { errorHandler } from '../src/middleware/errors.js';

async function serve(router, t) {
  const app = express();
  app.use('/api/public', router);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`);
}

test('public pricing catalogue returns the three subscription tiers without school authentication', async (t) => {
  const calls = [];
  const request = await serve(createPublicFeaturesRouter({
    async query(sql) {
      calls.push(sql);
      return { rows: [
        { code: 'tier_1', name: 'School Records & Results', pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000, currency: 'NGN', isAvailable: true, sortOrder: 1 },
        { code: 'tier_2', name: 'Communication & Teacher Tools', pricePerStudentKobo: 40000, minimumInvoiceKobo: 5000000, currency: 'NGN', isAvailable: true, sortOrder: 2 },
        { code: 'tier_3', name: 'Automation & Customization', pricePerStudentKobo: 60000, minimumInvoiceKobo: 7500000, currency: 'NGN', availabilityStatus: 'in_development', isAvailable: true, sortOrder: 3 },
      ] };
    },
  }), t);
  const response = await request('/api/public/tiers');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
  assert.equal(body.data.length, 3);
  assert.equal(body.data[2].availabilityStatus, 'in_development');
  assert.equal(body.data[2].isAvailable, true);
  assert.match(calls[0], /from tiers/i);
  assert.match(calls[0], /price_per_student_kobo/i);
});

test('legacy public per-feature catalogue is retired', async (t) => {
  const request = await serve(createPublicFeaturesRouter(), t);
  const response = await request('/api/public/features');
  const body = await response.json();
  assert.equal(response.status, 410);
  assert.match(body.error, /per-feature pricing has been retired/i);
});
