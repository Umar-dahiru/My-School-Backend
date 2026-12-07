import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createSmsRouter } from '../src/routes/sms.js';
import { createAnnouncementsRouter } from '../src/routes/announcements.js';
import { createRequireFeature } from '../src/utils/featureAccess.js';
import { errorHandler } from '../src/middleware/errors.js';

const ADMIN = { id: '22222222-2222-4222-8222-222222222222', name: 'Test Admin', role: 'admin' };

async function startApi({ smsActive = false, emailActive = false } = {}) {
  const checks = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = ADMIN;
    next();
  });
  app.use('/api/sms', createSmsRouter({
    requireFeature: createRequireFeature(async (key) => {
      checks.push(key);
      return key === 'sms_messaging' && smsActive;
    }),
  }));
  app.use('/api/announcements', createAnnouncementsRouter({
    hasActiveFeature: async (key) => {
      checks.push(key);
      return key === 'sms_messaging' ? smsActive : key === 'email_messaging' && emailActive;
    },
  }));
  app.use(errorHandler);

  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();

  return {
    checks,
    async request(path, body, method = 'POST') {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

test('dedicated SMS API denies an inactive subscription before exposing account details', async (t) => {
  const api = await startApi({ smsActive: false });
  t.after(() => api.close());

  const response = await api.request('/api/sms/account', undefined, 'GET');
  assert.equal(response.status, 403);
  assert.equal(response.body.error, 'This feature is not active for your school in the current term.');
  assert.deepEqual(api.checks, ['sms_messaging']);
});

test('dedicated SMS API reaches its handler when the SMS entitlement is active', async (t) => {
  const api = await startApi({ smsActive: true });
  t.after(() => api.close());

  const response = await api.request('/api/sms/account', undefined, 'GET');
  assert.equal(response.status, 200);
  assert.equal(response.body.configured, false);
  assert.deepEqual(api.checks, ['sms_messaging']);
});

test('announcement creation rejects SMS delivery when the SMS subscription is inactive', async (t) => {
  const api = await startApi({ smsActive: false });
  t.after(() => api.close());

  const response = await api.request('/api/announcements', {
    title: 'School notice',
    body: 'A notice for parents.',
    audience: 'parents_all',
    channels: { sms: true, email: false },
    smsText: 'School notice',
    deferSend: true,
  });

  assert.equal(response.status, 403);
  assert.match(response.body.error, /SMS messaging is not active/i);
  assert.deepEqual(api.checks, ['sms_messaging']);
});

test('announcement creation rejects email delivery when the email subscription is inactive', async (t) => {
  const api = await startApi({ emailActive: false });
  t.after(() => api.close());

  const response = await api.request('/api/announcements', {
    title: 'Staff notice',
    body: 'A notice for staff.',
    audience: 'staff',
    channels: { email: true, sms: false },
    deferSend: true,
  });

  assert.equal(response.status, 403);
  assert.match(response.body.error, /Email messaging is not active/i);
  assert.deepEqual(api.checks, ['email_messaging']);
});

test('announcement channel selection checks both requested entitlements independently', async (t) => {
  const api = await startApi({ smsActive: true, emailActive: false });
  t.after(() => api.close());

  const response = await api.request('/api/announcements', {
    title: 'Parent notice',
    body: 'A notice for parents.',
    audience: 'parents_all',
    channels: { email: true, sms: true },
    smsText: 'Parent notice',
    deferSend: true,
  });

  assert.equal(response.status, 403);
  assert.match(response.body.error, /Email messaging is not active/i);
  assert.deepEqual(api.checks, ['email_messaging']);
});
