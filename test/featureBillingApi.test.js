import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createSchoolFeaturesRouter } from '../src/routes/schoolFeatures.js';
import { createPlatformRouter } from '../src/routes/platform.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const FEATURE_ONE = '33333333-3333-4333-8333-333333333333';
const FEATURE_TWO = '44444444-4444-4444-8444-444444444444';
const ORDER_ID = '55555555-5555-4555-8555-555555555555';

function createState() {
  return {
    school: { id: SCHOOL_ID },
    features: [
      { id: FEATURE_ONE, feature_key: 'exam_papers', name: 'Examination Papers', price_per_term: '1000.25', currency: 'NGN', is_active: true },
      { id: FEATURE_TWO, feature_key: 'school_analytics', name: 'School Analytics', price_per_term: '2000.50', currency: 'NGN', is_active: true },
    ],
    order: null,
    items: [],
    subscriptions: [],
    events: [],
    audit: [],
    lockKeys: [],
    statements: [],
  };
}

function createDatabase(state) {
  const client = {
    async query(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      state.statements.push(statement);

      if (statement.startsWith('select pg_advisory_xact_lock(hashtextextended($1, 0))')) {
        state.lockKeys.push(params[0]);
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('with expired as (')) {
        return { rows: [], rowCount: 0 };
      }
      if (statement.startsWith('select id, revision, status from school_feature_orders')) {
        return { rows: state.order ? [{ id: state.order.id, revision: state.order.revision, status: state.order.status }] : [], rowCount: state.order ? 1 : 0 };
      }
      if (statement.startsWith('select id, total, currency, status, revision, academic_year, term from school_feature_orders')) {
        return { rows: state.order ? [{
          id: state.order.id, total: state.order.total, currency: state.order.currency,
          status: state.order.status, revision: state.order.revision,
          academic_year: state.order.academicYear, term: state.order.term,
        }] : [], rowCount: state.order ? 1 : 0 };
      }
      if (statement.startsWith('select id, academic_year, term, status, total, amount_paid, currency from school_feature_orders')) {
        return { rows: state.order ? [{
          id: state.order.id, academic_year: state.order.academicYear, term: state.order.term,
          status: state.order.status, total: state.order.total,
          amount_paid: state.order.amountPaid, currency: state.order.currency,
        }] : [], rowCount: state.order ? 1 : 0 };
      }
      if (statement.startsWith('select id, feature_key, name, price_per_term, currency from saas_features')) {
        const ids = params[0];
        return { rows: state.features.filter((feature) => ids.includes(feature.id) && feature.is_active), rowCount: ids.length };
      }
      if (statement.startsWith('select feature_id from school_feature_subscriptions')) {
        const ids = params[3] || [];
        const active = state.subscriptions.filter((subscription) =>
          subscription.status === 'active' && ids.includes(subscription.featureId)
        );
        return { rows: active.map((subscription) => ({ feature_id: subscription.featureId })), rowCount: active.length };
      }
      if (statement.startsWith('select max(revision) as revision from school_feature_orders')) {
        return { rows: [{ revision: state.order?.revision ?? null }], rowCount: 1 };
      }
      if (statement.startsWith('select count(*)::int as total from school_feature_order_items oi')) {
        return { rows: [{ total: state.items.filter((item) => item.isActive).length }], rowCount: 1 };
      }
      if (statement.startsWith('select count(*)::int as total from school_feature_order_items')) {
        return { rows: [{ total: state.items.length }], rowCount: 1 };
      }
      if (statement.startsWith('select oi.id, oi.feature_id, oi.feature_key_snapshot')) {
        return { rows: state.items.map((item) => ({
          id: item.id, feature_id: item.featureId, feature_key_snapshot: item.featureKey,
          feature_name_snapshot: item.featureName, price_per_term_snapshot: item.price,
          currency: item.currency, featureActive: item.isActive,
        })), rowCount: state.items.length };
      }
      if (statement.startsWith('insert into school_feature_orders')) {
        state.order = {
          id: ORDER_ID, academicYear: params[1], term: params[2], revision: params[3],
          status: 'draft', currency: params[4], subtotal: params[5], total: params[5],
          amountPaid: 0, paymentReference: '', paymentEvidenceUrl: '',
          submittedAt: null, reviewedAt: null, reviewNote: '',
        };
        return { rows: [{ id: ORDER_ID }], rowCount: 1 };
      }
      if (statement.startsWith('insert into school_feature_order_items')) {
        state.items.push({
          id: `item-${state.items.length + 1}`, featureId: params[2],
          featureKey: params[3], featureName: params[4], price: params[5],
          currency: params[6], isActive: true,
        });
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('update school_feature_orders')) {
        if (statement.includes("set status = 'pending_review'")) {
          state.order.status = 'pending_review';
          state.order.amountPaid = params[0];
          state.order.paymentReference = params[1];
          state.order.paymentEvidenceUrl = params[2];
        } else if (statement.includes("set status = 'approved'")) {
          state.order.status = 'approved';
          state.order.reviewedBy = params[0];
          state.order.reviewNote = params[1];
        } else if (statement.includes("set status = 'rejected'")) {
          state.order.status = 'rejected';
          state.order.reviewedBy = params[0];
          state.order.reviewNote = params[1];
        } else if (statement.includes("set status = 'cancelled'")) {
          state.order.status = 'cancelled';
        }
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('insert into school_feature_subscriptions')) {
        state.subscriptions.push({
          schoolId: params[0], featureId: params[1], orderId: params[2],
          orderItemId: params[3], academicYear: params[4], term: params[5],
          featureKey: params[6], featureName: params[7], price: params[8],
          currency: params[9], expiresAt: params[10], status: 'active',
        });
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('insert into school_feature_order_events')) {
        state.events.push({ sql: statement, params });
        return { rows: [], rowCount: 1 };
      }
      if (statement.startsWith('insert into platform_audit_logs')) {
        state.audit.push({ sql: statement, params });
        return { rows: [], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL in API test: ${statement}`);
    },
  };

  return {
    async query(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      if (statement.startsWith('select id, academic_year as "academicyear"')) {
        if (!state.order || state.order.id !== params[1]) return { rows: [], rowCount: 0 };
        return { rows: [state.order], rowCount: 1 };
      }
      if (statement.startsWith('select id from schools')) {
        return { rows: state.school && params[0] === SCHOOL_ID ? [state.school] : [], rowCount: state.school ? 1 : 0 };
      }
      if (statement.startsWith('select id, feature_id as "featureid"')) {
        return { rows: state.items.map((item) => ({
          id: item.id, featureId: item.featureId, featureKey: item.featureKey,
          featureName: item.featureName, pricePerTerm: Number(item.price), currency: item.currency,
        })), rowCount: state.items.length };
      }
      throw new Error(`Unexpected query in API test: ${statement}`);
    },
    async queryOne(sql, params = []) {
      const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      if (statement.startsWith('select id from schools')) {
        return state.school && params[0] === SCHOOL_ID ? state.school : undefined;
      }
      if (statement.startsWith('select id, academic_year as "academicyear"')) {
        return state.order && state.order.id === params[1] ? state.order : undefined;
      }
      throw new Error(`Unexpected queryOne in API test: ${statement}`);
    },
    async transaction(callback) {
      return callback(client);
    },
    currentTenantId() {
      return SCHOOL_ID;
    },
    async runWithTenantContext(_schoolId, callback) {
      return callback();
    },
  };
}

async function startApi(state) {
  const database = createDatabase(state);
  const app = express();
  app.use(express.json());
  app.use('/api/school-features', (req, _res, next) => {
    req.user = { id: ADMIN_ID, role: 'admin', schoolId: SCHOOL_ID };
    next();
  }, createSchoolFeaturesRouter(database));
  app.use('/api/platform', (req, _res, next) => {
    req.user = { id: ADMIN_ID, role: 'platform_admin', isPlatformAdmin: true };
    next();
  }, createPlatformRouter(database));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    state,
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

test('school feature ordering creates an itemized draft and calculates its total on the server', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const response = await api.request('/api/school-features/orders/current', {
    academicYear: '2026/2027',
    term: 'First Term',
    featureIds: [FEATURE_ONE, FEATURE_TWO],
  }, 'PUT');

  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'draft');
  assert.equal(response.body.total, 3000.75);
  assert.equal(response.body.items.length, 2);
  assert.deepEqual(response.body.items.map((item) => item.featureKey).sort(), ['exam_papers', 'school_analytics']);
  assert.equal(api.state.events.length, 1);
  assert.equal(api.state.subscriptions.length, 0);
});

test('school feature ordering takes a school-and-period advisory lock before reading revisions', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const response = await api.request('/api/school-features/orders/current', {
    academicYear: '2026/2027', term: 'First Term', featureIds: [FEATURE_ONE],
  }, 'PUT');

  assert.equal(response.status, 200);
  assert.deepEqual(api.state.lockKeys, [
    `school-feature-order:${SCHOOL_ID}:2026/2027:First Term`,
  ]);
  const lockIndex = api.state.statements.findIndex((sql) => sql.startsWith('select pg_advisory_xact_lock'));
  const revisionIndex = api.state.statements.findIndex((sql) => sql.startsWith('select id, revision, status from school_feature_orders'));
  assert.ok(lockIndex >= 0);
  assert.ok(revisionIndex > lockIndex);
});

test('payment submission rejects an incorrect amount and moves a valid exact payment to review without activating features', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const draft = await api.request('/api/school-features/orders/current', {
    academicYear: '2026/2027', term: 'First Term', featureIds: [FEATURE_ONE, FEATURE_TWO],
  }, 'PUT');
  assert.equal(draft.status, 200);

  const wrongAmount = await api.request(`/api/school-features/orders/${ORDER_ID}/submit-payment`, {
    paymentReference: 'BANK-REF-001', amountPaid: 3000.74,
  });
  assert.equal(wrongAmount.status, 400);
  assert.equal(api.state.order.status, 'draft');

  const submitted = await api.request(`/api/school-features/orders/${ORDER_ID}/submit-payment`, {
    paymentReference: 'BANK-REF-002',
    amountPaid: 3000.75,
    paymentEvidenceUrl: 'https://payments.example.test/receipt/002',
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.body.status, 'pending_review');
  assert.equal(submitted.body.amountPaid, 3000.75);
  assert.equal(api.state.subscriptions.length, 0);
  assert.equal(api.state.events.some((event) => event.sql.includes('payment_submitted')), true);
});

test('SaaS Admin approval atomically approves the order and activates one subscription per selected feature', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  await api.request('/api/school-features/orders/current', {
    academicYear: '2026/2027', term: 'First Term', featureIds: [FEATURE_ONE, FEATURE_TWO],
  }, 'PUT');
  await api.request(`/api/school-features/orders/${ORDER_ID}/submit-payment`, {
    paymentReference: 'BANK-REF-003', amountPaid: 3000.75,
  });

  const response = await api.request(`/api/platform/schools/${SCHOOL_ID}/feature-orders/${ORDER_ID}/decision`, {
    decision: 'approve', note: 'Payment verified', expiresAt: '2099-08-31',
  });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { orderId: ORDER_ID, status: 'approved' });
  assert.equal(api.state.order.status, 'approved');
  assert.equal(api.state.subscriptions.length, 2);
  assert.ok(api.state.subscriptions.every((subscription) => subscription.status === 'active'));
  assert.ok(api.state.subscriptions.every((subscription) => subscription.expiresAt === '2099-08-31'));
  assert.equal(api.state.events.some((event) => event.sql.includes("'approved'")), true);
  assert.equal(api.state.audit.length, 1);
});

test('SaaS Admin rejection records the decision but never activates subscriptions', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  await api.request('/api/school-features/orders/current', {
    academicYear: '2026/2027', term: 'First Term', featureIds: [FEATURE_ONE],
  }, 'PUT');
  await api.request(`/api/school-features/orders/${ORDER_ID}/submit-payment`, {
    paymentReference: 'BANK-REF-004', amountPaid: 1000.25,
  });

  const response = await api.request(`/api/platform/schools/${SCHOOL_ID}/feature-orders/${ORDER_ID}/decision`, {
    decision: 'reject', note: 'Payment evidence is insufficient',
  });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { orderId: ORDER_ID, status: 'rejected' });
  assert.equal(api.state.order.status, 'rejected');
  assert.equal(api.state.subscriptions.length, 0);
  assert.equal(api.state.events.some((event) => event.sql.includes("'rejected'")), true);
  assert.equal(api.state.audit.length, 1);
});

test('SaaS Admin cannot approve a pending payment without a future expiry date', async (t) => {
  const api = await startApi(createState());
  t.after(() => api.close());

  const draft = await api.request('/api/school-features/orders/current', {
    academicYear: '2026/2027', term: 'First Term', featureIds: [FEATURE_ONE],
  }, 'PUT');
  assert.equal(draft.status, 200);
  const submitted = await api.request(`/api/school-features/orders/${ORDER_ID}/submit-payment`, {
    paymentReference: 'BANK-REF-005', amountPaid: 1000.25,
  });
  assert.equal(submitted.status, 200);

  const response = await api.request(`/api/platform/schools/${SCHOOL_ID}/feature-orders/${ORDER_ID}/decision`, {
    decision: 'approve', note: 'Verified',
  });

  assert.equal(response.status, 400);
  assert.equal(api.state.order.status, 'pending_review');
  assert.equal(api.state.subscriptions.length, 0);
});
