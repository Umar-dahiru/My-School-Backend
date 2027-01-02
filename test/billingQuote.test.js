import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createBillingRouter } from '../src/routes/billing.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const TIER_ID = '33333333-3333-4333-8333-333333333333';
const SNAPSHOT_ID = '44444444-4444-4444-8444-444444444444';

async function start({ baselineDate, termStartDate, snapshot = null, enrollmentCount = 0, outstanding = null }) {
  const calls = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID, role: 'admin' };
    next();
  });
  app.use('/billing', createBillingRouter({
    currentTenantId: () => SCHOOL_ID,
    query: async (sql, params) => {
      calls.push({ kind: 'query', sql, params });
      return { rows: [] };
    },
    queryOne: async (sql, params) => {
      calls.push({ kind: 'queryOne', sql, params });
      if (/select pending_tier_id as "pendingTierId" from school_subscriptions/i.test(sql)) return null;
      if (sql.includes('from billing_quotes')) return outstanding;
      if (sql.includes('from tiers')) {
        return {
          id: TIER_ID, code: 'tier_1', name: 'Tier 1',
          pricePerStudentKobo: 20000, minimumInvoiceKobo: 3000000, isAvailable: true,
        };
      }
      if (sql.includes('from settings')) return { academicYear: '2026/2027', term: 'First Term' };
      if (sql.includes('from report_periods')) return { termStartDate, periodEndDate: '2027-01-31' };
      if (sql.includes('from student_enrollment_baselines')) return { baselineDate };
      if (sql.includes('from enrollment_billing_snapshots')) return snapshot;
      if (sql.includes('from student_enrollment_events')) return { studentCount: enrollmentCount };
      if (sql.includes('insert into billing_quotes')) {
        return { id: '55555555-5555-4555-8555-555555555555', expiresAt: '2026-12-15T12:30:00.000Z' };
      }
      throw new Error('Unexpected query: ' + sql);
    },
  }));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    calls,
    async quote() {
      const response = await fetch(`http://127.0.0.1:${address.port}/billing/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tierId: TIER_ID }),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

test('quotes use append-only enrollment history for term starts after the school baseline', async (t) => {
  const api = await start({
    baselineDate: '2026-12-01',
    termStartDate: '2026-12-10',
    enrollmentCount: 17,
  });
  t.after(() => api.close());
  const response = await api.quote();
  assert.equal(response.status, 201);
  assert.equal(response.body.studentCount, 17);
  assert.equal(response.body.enrollmentSource, 'event_history');
  const insert = api.calls.find((call) => call.sql.includes('insert into billing_quotes'));
  assert.ok(insert);
  assert.equal(insert.params[10], 'event_history');
  assert.equal(insert.params[11], null);
});

test('quotes use an exact Platform Admin-approved snapshot for terms at or before the baseline', async (t) => {
  const api = await start({
    baselineDate: '2026-12-10',
    termStartDate: '2026-12-10',
    snapshot: { id: SNAPSHOT_ID, studentCount: 22 },
  });
  t.after(() => api.close());
  const response = await api.quote();
  assert.equal(response.status, 201);
  assert.equal(response.body.studentCount, 22);
  assert.equal(response.body.enrollmentSource, 'approved_snapshot');
  const insert = api.calls.find((call) => call.sql.includes('insert into billing_quotes'));
  assert.equal(insert.params[10], 'approved_snapshot');
  assert.equal(insert.params[11], SNAPSHOT_ID);
  assert.equal(api.calls.some((call) => call.sql.includes('from student_enrollment_events')), false);
});

test('quotes fail closed when a pre-baseline term has no approved snapshot', async (t) => {
  const api = await start({
    baselineDate: '2026-12-10',
    termStartDate: '2026-12-09',
  });
  t.after(() => api.close());
  const response = await api.quote();
  assert.equal(response.status, 409);
  assert.match(response.body.error, /Platform Admin must approve an enrollment snapshot/i);
  assert.equal(api.calls.some((call) => call.sql.includes('insert into billing_quotes')), false);
});


test('reuses an existing invoice for the same school term and tier', async (t) => {
  const existing = {
    quoteId: '55555555-5555-4555-8555-555555555555',
    tierId: TIER_ID,
    academicYear: '2026/2027',
    term: 'First Term',
    termStartDate: '2026-12-10',
    periodEndDate: '2027-01-31',
    enrollmentSource: 'event_history',
    studentCount: 17,
    pricePerStudentKobo: 20000,
    minimumInvoiceKobo: 3000000,
    totalKobo: 3000000,
    expiresAt: '2026-12-15T12:30:00.000Z',
    invoiceNumber: 'NXT-INV-2026-000001',
  };
  const api = await start({
    baselineDate: '2026-12-01',
    termStartDate: '2026-12-10',
    enrollmentCount: 17,
    outstanding: existing,
  });
  t.after(() => api.close());
  const response = await api.quote();
  assert.equal(response.status, 200);
  assert.equal(response.body.quoteId, existing.quoteId);
  assert.equal(response.body.invoiceNumber, existing.invoiceNumber);
  assert.equal(api.calls.some((call) => call.sql.includes('insert into billing_quotes')), false);
});
