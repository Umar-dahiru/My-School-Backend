import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPublicFeaturesRouter } from '../src/routes/publicFeatures.js';

test('public feature catalogue returns only active module pricing without school authentication', async (t) => {
  const calls = [];
  const app = express();
  app.use('/api/public', createPublicFeaturesRouter({
    async query(sql) {
      calls.push(sql);
      return {
        rows: [
          { featureKey: 'attendance', name: 'Attendance', description: 'Track attendance.', pricePerTerm: 2500, currency: 'NGN' },
        ],
      };
    },
  }));
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/public/features`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
  assert.deepEqual(body.data, [
    { featureKey: 'attendance', name: 'Attendance', description: 'Track attendance.', pricePerTerm: 2500, currency: 'NGN' },
  ]);
  assert.match(calls[0], /where is_active = true/i);
  assert.match(calls[0], /price_per_term/i);
});
