import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createBillingRouter } from '../src/routes/billing.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_A = '11111111-1111-4111-8111-111111111111';
const SCHOOL_B = '99999999-9999-4999-8999-999999999999';
const FOREIGN_INVOICE = '88888888-8888-4888-8888-888888888888';
const FOREIGN_NOTICE = '77777777-7777-4777-8777-777777777777';

async function serve() {
  const router = createBillingRouter({
    query: async () => ({ rows: [], rowCount: 0 }),
    queryOne: async (sql, params = []) => {
      if (sql.includes('from billing_quotes')) return null;
      if (sql.includes('update school_notifications')) return null;
      if (sql.includes('select school_code')) return { schoolCode: 'SCHOOL-A' };
      return null;
    },
    currentTenantId: () => SCHOOL_A,
    now: () => new Date('2027-01-01T00:00:00.000Z'),
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: '22222222-2222-4222-8222-222222222222', role: 'admin', schoolId: SCHOOL_A }; next(); });
  app.use(router);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    async request(path, method, body) {
      const response = await fetch('http://127.0.0.1:' + address.port + path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); },
  };
}

test('another school invoice IDs cannot be quoted into invoices or marked paid', async (t) => {
  const api = await serve();
  t.after(() => api.close());
  const create = await api.request('/invoices', 'POST', { quoteId: FOREIGN_INVOICE });
  assert.equal(create.status, 404);
  assert.match(create.body.error, /quote was not found/i);
  const paid = await api.request('/invoices/' + FOREIGN_INVOICE + '/paid', 'POST', {});
  assert.equal(paid.status, 404);
  assert.match(paid.body.error, /invoice not found/i);
});

test('another school notification IDs cannot be acknowledged', async (t) => {
  const api = await serve();
  t.after(() => api.close());
  const response = await api.request('/notifications/' + FOREIGN_NOTICE + '/read', 'POST', {});
  assert.equal(response.status, 404);
  assert.match(response.body.error, /notification not found/i);
});
