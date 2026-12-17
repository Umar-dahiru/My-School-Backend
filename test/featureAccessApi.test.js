import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createRequireFeature } from '../src/utils/featureAccess.js';
import { errorHandler } from '../src/middleware/errors.js';

async function startApi(hasActiveFeature) {
  const app = express();
  app.get('/protected', createRequireFeature(hasActiveFeature)('sms_messaging'), (_req, res) => {
    res.json({ reached: true });
  });
  app.use(errorHandler);

  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();

  return {
    async get() {
      const response = await fetch(`http://127.0.0.1:${address.port}/protected`);
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

test('feature entitlement middleware denies an inactive module before its handler runs', async (t) => {
  const api = await startApi(async (featureKey) => {
    assert.equal(featureKey, 'sms_messaging');
    return false;
  });
  t.after(() => api.close());

  const response = await api.get();
  assert.equal(response.status, 403);
  assert.equal(response.body.error, 'This feature is not active for your school in the current term.');
});

test('feature entitlement middleware allows an active module to reach its handler', async (t) => {
  const api = await startApi(async (featureKey) => {
    assert.equal(featureKey, 'sms_messaging');
    return true;
  });
  t.after(() => api.close());

  const response = await api.get();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { reached: true });
});

test('feature entitlement middleware forwards entitlement lookup errors to Express error handling', async (t) => {
  const api = await startApi(async () => {
    const error = new Error('Entitlement lookup unavailable');
    error.status = 503;
    throw error;
  });
  t.after(() => api.close());

  const response = await api.get();
  assert.equal(response.status, 503);
  assert.equal(response.body.error, 'Entitlement lookup unavailable');
});

test('feature entitlement middleware rejects malformed feature keys at registration', () => {
  assert.throws(
    () => createRequireFeature(async () => true)('Invalid Key'),
    /invalid feature key/i
  );
});
