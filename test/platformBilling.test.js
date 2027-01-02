import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPlatformBillingRouter } from '../src/routes/platformBilling.js';
import { errorHandler } from '../src/middleware/errors.js';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';

async function serve(user, transaction = async () => ({ confirmed: true }), dependencies = {}) {
  let transactionCalls = 0;
  const router = createPlatformBillingRouter({
    query: async () => ({ rows: [], rowCount: 0 }),
    transaction: async (callback) => {
      transactionCalls += 1;
      return transaction(callback);
    },
    ...dependencies,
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


test('payment confirmation scopes school notifications and emails active-plan confirmation to school admins', async (t) => {
  const calls = [];
  const emails = [];
  const api = await serve({
    id: '55555555-5555-4555-8555-555555555555',
    role: 'platform_admin',
    isPlatformAdmin: true,
  }, async (callback) => callback({
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes('from payments p')) return { rows: [{
        id: PAYMENT_ID,
        school_id: '66666666-6666-4666-8666-666666666666',
        quote_id: '77777777-7777-4777-8777-777777777777',
        tier_id: '88888888-8888-4888-8888-888888888888',
        student_count: 100,
        amount_kobo: 5000000,
        payment_reference: 'BANK-REF-123',
        status: 'pending_review',
        academic_year: '2026/2027',
        term: 'First Term',
        term_start_date: '2026-09-01',
        period_end_date: '2026-12-18',
        invoice_number: 'NXT-INV-2027-000001',
        school_name: 'Example Academy',
        school_code: 'NXT-ABC123',
        tier_code: 'tier_2',
        tier_name: 'Tier 2',
        tier_availability_status: 'live',
        is_available: true,
        price_per_student_kobo: 40000,
        minimum_invoice_kobo: 5000000,
      }], rowCount: 1 };
      if (sql.includes('coalesce(ends_at')) return { rows: [], rowCount: 0 };
      if (sql.includes("nextval('subscription_receipt_number_seq')")) return { rows: [{ value: 12 }], rowCount: 1 };
      if (sql.includes('insert into school_subscriptions')) return { rows: [{ id: '99999999-9999-4999-8999-999999999999', endsAt: '2027-03-19T23:00:00.000Z' }], rowCount: 1 };
      if (sql.includes('select distinct u.email')) return { rows: [{ email: 'admin@example.edu', name: 'School Admin' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  }), {
    emailConfigured: () => true,
    sendEmail: async (message) => { emails.push(message); },
    logger: { warn() {}, error() {} },
  });
  t.after(() => api.close());

  const response = await api.confirm();
  assert.equal(response.status, 200);
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].recipients, ['admin@example.edu']);
  assert.equal(emails[0].fromName, 'NEXTECH SMS');
  assert.match(emails[0].subject, /subscription is now active/i);
  assert.match(emails[0].html, /NEXTECH/);
  assert.match(emails[0].html, /Example Academy/);
  assert.match(emails[0].html, /NXT-RCP-2027-000012/);

  const tenantContextIndex = calls.findIndex((sql) => sql.includes("set_config('app.tenant_id'"));
  const notificationIndex = calls.findIndex((sql) => sql.includes('insert into school_notifications'));
  assert.ok(tenantContextIndex >= 0, 'the transaction must establish the verified school tenant');
  assert.ok(notificationIndex > tenantContextIndex, 'the RLS-scoped notification insert must follow tenant context setup');
});

test('email provider failure does not undo an already committed payment activation', async (t) => {
  let emailAttempted = false;
  const api = await serve({
    id: '55555555-5555-4555-8555-555555555555',
    role: 'platform_admin',
    isPlatformAdmin: true,
  }, async (callback) => callback({
    query: async (sql) => {
      if (sql.includes('from payments p')) return { rows: [{
        id: PAYMENT_ID, school_id: '66666666-6666-4666-8666-666666666666',
        quote_id: '77777777-7777-4777-8777-777777777777', tier_id: '88888888-8888-4888-8888-888888888888',
        student_count: 100, amount_kobo: 5000000, status: 'pending_review',
        academic_year: '2026/2027', term: 'First Term', term_start_date: '2026-09-01',
        period_end_date: '2026-12-18', invoice_number: 'NXT-INV-2027-000001',
        school_name: 'Example Academy', school_code: 'NXT-ABC123', tier_name: 'Tier 2',
        tier_code: 'tier_2', tier_availability_status: 'live', is_available: true,
        price_per_student_kobo: 40000, minimum_invoice_kobo: 5000000,
      }], rowCount: 1 };
      if (sql.includes("nextval('subscription_receipt_number_seq')")) return { rows: [{ value: 13 }], rowCount: 1 };
      if (sql.includes('insert into school_subscriptions')) return { rows: [{ id: '99999999-9999-4999-8999-999999999999', endsAt: '2027-03-19T23:00:00.000Z' }], rowCount: 1 };
      if (sql.includes('select distinct u.email')) return { rows: [{ email: 'admin@example.edu' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  }), {
    emailConfigured: () => true,
    sendEmail: async () => { emailAttempted = true; throw new Error('provider unavailable'); },
    logger: { warn() {}, error() {} },
  });
  t.after(() => api.close());

  const response = await api.confirm();
  assert.equal(response.status, 200);
  assert.equal(emailAttempted, true);
  assert.equal(response.body.paymentId, PAYMENT_ID);
  assert.ok(response.body.subscriptionId);
});
