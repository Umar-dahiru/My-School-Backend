import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createBillingRouter } from '../src/routes/billing.js';
import { createPlatformRouter } from '../src/routes/platform.js';
import { calculateTierQuote } from '../src/utils/tierBilling.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const TIER_1_ID = '33333333-3333-4333-8333-333333333333';
const TIER_3_ID = '44444444-4444-4444-8444-444444444444';

async function serve(router, user = { id: ADMIN_ID, role: 'admin', schoolId: SCHOOL_ID }) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use(router);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    async request(path, options = {}) {
      const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
        ...options,
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

function billingDatabase({ tierAvailable = true, studentCount = 100, tenantId = SCHOOL_ID } = {}) {
  const calls = [];
  const tier = {
    id: TIER_1_ID, code: 'tier_1', name: 'School Records & Results',
    pricePerStudentKobo: '20000', minimumInvoiceKobo: '3000000', isAvailable: tierAvailable,
  };
  return {
    calls,
    currentTenantId: () => tenantId,
    async query(sql, params = []) {
      calls.push({ sql: sql.replace(/\\s+/g, ' ').trim(), params });
      if (sql.includes('from school_subscriptions ss')) {
        return { rows: [{
          id: '66666666-6666-4666-8666-666666666666',
          status: 'trial', tierCode: 'tier_2', tierName: 'Communication & Teacher Tools',
          studentCountAtBilling: 0, currency: 'NGN',
        }], rowCount: 1 };
      }
      if (sql.includes('from tiers')) {
        return { rows: [
          { ...tier, currency: 'NGN', sortOrder: 1 },
          { id: TIER_3_ID, code: 'tier_3', name: 'Automation & Customization',
            pricePerStudentKobo: '60000', minimumInvoiceKobo: '7500000',
            currency: 'NGN', availabilityStatus: 'coming_soon', isAvailable: false, sortOrder: 3 },
        ], rowCount: 2 };
      }
      throw new Error('Unexpected query: ' + sql);
    },
    async queryOne(sql, params = []) {
      calls.push({ sql: sql.replace(/\\s+/g, ' ').trim(), params });
      if (/select pending_tier_id as "pendingTierId" from school_subscriptions/i.test(sql)) return null;
      if (sql.includes('from billing_quotes')) return null;
      if (/from tiers\s+where id = \$1/i.test(sql)) return params[0] === TIER_1_ID ? tier : undefined;
      if (sql.includes('from school_subscriptions ss')) return {
        id: '66666666-6666-4666-8666-666666666666',
        status: 'trial', tierId: '77777777-7777-4777-8777-777777777777',
        tierCode: 'tier_2', tierName: 'Communication & Teacher Tools',
        studentCountAtBilling: 0, currency: 'NGN',
      };
      if (sql.includes('from settings')) return { academicYear: '2026/2027', term: 'First Term' };
      if (sql.includes('from report_periods')) return { termStartDate: '2026-09-01', periodEndDate: '2026-12-18' };
      if (sql.includes('from student_enrollment_baselines')) return { baselineDate: '2026-08-31' };
      if (sql.includes('from student_enrollment_events')) return { studentCount };
      if (sql.includes('insert into billing_quotes')) return {
        id: '55555555-5555-4555-8555-555555555555',
        expiresAt: '2026-12-14T19:30:00.000Z',
        createdAt: '2026-12-14T19:00:00.000Z',
      };
      throw new Error('Unexpected queryOne: ' + sql);
    },
  };
}

test('tier quote applies the minimum invoice when per-student total is lower', () => {
  assert.deepEqual(calculateTierQuote({
    studentCount: 100, pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000,
  }), {
    studentCount: 100, pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000,
    totalKobo: 3000000, minimumApplied: true, currency: 'NGN',
  });
});

test('tier quote uses the per-student total when it exceeds the minimum', () => {
  const quote = calculateTierQuote({
    studentCount: 200, pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000,
  });
  assert.equal(quote.totalKobo, 4000000);
  assert.equal(quote.minimumApplied, false);
});

test('tier quote calculator rejects unsafe and negative integer inputs', () => {
  assert.throws(() => calculateTierQuote({
    studentCount: -1, pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000,
  }), /non-negative safe integer/i);
  assert.throws(() => calculateTierQuote({
    studentCount: Number.MAX_SAFE_INTEGER, pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000,
  }), /supported integer range/i);
});

test('school tier catalogue exposes Tier 3 as coming soon and unavailable', async (t) => {
  const db = billingDatabase();
  const api = await serve(createBillingRouter(db));
  t.after(() => api.close());
  const response = await api.request('/tiers');
  assert.equal(response.status, 200);
  assert.equal(response.body.data.find((tier) => tier.code === 'tier_3').availabilityStatus, 'coming_soon');
  assert.equal(response.body.data.find((tier) => tier.code === 'tier_3').isAvailable, false);
});

test('school can read its current subscription and subscription history', async (t) => {
  const db = billingDatabase();
  const api = await serve(createBillingRouter(db));
  t.after(() => api.close());
  const current = await api.request('/subscription');
  assert.equal(current.status, 200);
  assert.equal(current.body.subscription.tierCode, 'tier_2');
  const history = await api.request('/history');
  assert.equal(history.status, 200);
  assert.equal(history.body.data[0].status, 'trial');
  assert.deepEqual(db.calls[0].params, [SCHOOL_ID]);
  assert.deepEqual(db.calls[1].params, [SCHOOL_ID]);
});

test('quote derives tenant and enrolled student count from authenticated server context', async (t) => {
  const db = billingDatabase({ studentCount: 100 });
  const api = await serve(createBillingRouter(db));
  t.after(() => api.close());
  const response = await api.request('/quote', {
    method: 'POST', body: JSON.stringify({ tierId: TIER_1_ID }),
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.studentCount, 100);
  assert.equal(response.body.termStartDate, '2026-09-01');
  assert.equal(response.body.totalKobo, 3000000);
  const countQuery = db.calls.find((call) => call.sql.includes('from student_enrollment_events'));
  assert.deepEqual(countQuery.params, [SCHOOL_ID, '2026-09-01']);
  const insert = db.calls.find((call) => call.sql.includes('insert into billing_quotes'));
  assert.equal(insert.params[0], SCHOOL_ID);
  assert.equal(insert.params[4], '2026-09-01');
  assert.equal(insert.params[5], '2026-12-18');
  assert.equal(insert.params[6], 100);
});

test('quote rejects client-supplied tenant, student count or amount', async (t) => {
  const db = billingDatabase();
  const api = await serve(createBillingRouter(db));
  t.after(() => api.close());
  const response = await api.request('/quote', {
    method: 'POST',
    body: JSON.stringify({ tierId: TIER_1_ID, schoolId: '99999999-9999-4999-8999-999999999999', studentCount: 1, amountKobo: 1 }),
  });
  assert.equal(response.status, 400);
  assert.equal(db.calls.length, 0);
});

test('quote rejects Tier 3 while it is coming soon', async (t) => {
  const db = billingDatabase();
  const original = db.queryOne;
  db.queryOne = async (sql, params = []) => {
    if (/from tiers\s+where id = \$1/i.test(sql)) return {
      id: TIER_3_ID, code: 'tier_3', name: 'Automation & Customization',
      pricePerStudentKobo: '60000', minimumInvoiceKobo: '7500000', availabilityStatus: 'coming_soon', isAvailable: false,
    };
    return original(sql, params);
  };
  const api = await serve(createBillingRouter(db));
  t.after(() => api.close());
  const response = await api.request('/quote', {
    method: 'POST', body: JSON.stringify({ tierId: TIER_3_ID }),
  });
  assert.equal(response.status, 409);
  assert.match(response.body.error, /not available yet/i);
  assert.equal(db.calls.some(call => call.sql.includes('insert into billing_quotes')), false);
});

test('quote refuses to operate without authenticated tenant context', async (t) => {
  const db = billingDatabase({ tenantId: null });
  const api = await serve(createBillingRouter(db));
  t.after(() => api.close());
  const response = await api.request('/quote', {
    method: 'POST', body: JSON.stringify({ tierId: TIER_1_ID }),
  });
  assert.equal(response.status, 401);
});

test('Platform Admin can set Tier 3 lifecycle status without changing its price', async (t) => {
  const calls = [];
  const router = createPlatformRouter({
    transaction: async (callback) => callback({
      async query(sql, params = []) {
        calls.push({ sql, params });
        if (sql.includes('from tiers')) return { rows: [{
          id: TIER_3_ID, code: 'tier_3', name: 'Automation & Customization',
          pricePerStudentKobo: '60000', minimumInvoiceKobo: '7500000', availabilityStatus: 'coming_soon', isAvailable: false,
        }], rowCount: 1 };
        if (sql.includes('update tiers')) return { rows: [{
          id: TIER_3_ID, code: 'tier_3', name: 'Automation & Customization',
          pricePerStudentKobo: '60000', minimumInvoiceKobo: '7500000', availabilityStatus: 'in_development', isAvailable: true,
        }], rowCount: 1 };
        if (sql.includes('insert into platform_audit_logs')) return { rows: [], rowCount: 1 };
        throw new Error('Unexpected SQL: ' + sql);
      },
    }),
  });
  const api = await serve(router, { id: ADMIN_ID, role: 'platform_admin', isPlatformAdmin: true });
  t.after(() => api.close());
  const response = await api.request(`/tiers/${TIER_3_ID}`, {
    method: 'PATCH', body: JSON.stringify({ availabilityStatus: 'in_development' }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.availabilityStatus, 'in_development');
  assert.equal(response.body.pricePerStudentKobo, '60000');
  assert.equal(calls[1].params[0], 60000);
  assert.equal(calls.length, 3);
});
