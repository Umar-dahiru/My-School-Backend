import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPlatformRouter } from '../src/routes/platform.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const SNAPSHOT_ID = '33333333-3333-4333-8333-333333333333';

async function start({ baselineDate = '2026-12-15', existingSnapshot = false, configuredTermStartDate = '2026-09-01' } = {}) {
  const statements = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: ADMIN_ID, role: 'platform_admin', isPlatformAdmin: true };
    next();
  });
  app.use('/platform', createPlatformRouter({
    queryOne: async (sql, params) => {
      statements.push({ sql, params });
      if (sql.includes('from schools')) return { id: SCHOOL_ID };
      if (sql.includes('from student_enrollment_baselines')) return { baselineDate };
      if (sql.includes('from report_periods')) return { termStartDate: configuredTermStartDate };
      throw new Error('Unexpected queryOne: ' + sql);
    },
    query: async (sql, params) => {
      statements.push({ sql, params });
      return { rows: [] };
    },
    transaction: async (callback) => callback({
      query: async (sql, params) => {
        statements.push({ sql, params });
        if (sql.includes('from student_enrollment_baselines')) {
          return { rows: [{ baseline_date: baselineDate }] };
        }
        if (sql.includes('insert into enrollment_billing_snapshots')) {
          return existingSnapshot
            ? { rowCount: 0, rows: [] }
            : {
              rowCount: 1,
              rows: [{
                id: SNAPSHOT_ID, schoolId: SCHOOL_ID, academicYear: '2026/2027',
                term: 'First Term', termStartDate: '2026-09-01', studentCount: 83,
                approvalNote: 'Verified against signed school register.',
                approvedBy: ADMIN_ID, approvedAt: '2026-12-15T10:00:00.000Z',
              }],
            };
        }
        return { rowCount: 1, rows: [] };
      },
    }),
  }));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    statements,
    async list() {
      const response = await fetch(`http://127.0.0.1:${address.port}/platform/schools/${SCHOOL_ID}/enrollment-snapshots`);
      return { status: response.status, body: await response.json() };
    },
    async approve(termStartDate = '2026-09-01', attestation = true) {
      const response = await fetch(`http://127.0.0.1:${address.port}/platform/schools/${SCHOOL_ID}/enrollment-snapshots`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          academicYear: '2026/2027',
          term: 'First Term',
          termStartDate,
          studentCount: 83,
          approvalNote: 'Verified against signed school register.',
          verifiedAgainstOfficialRegister: attestation,
        }),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

test('Platform Admin can approve an auditable snapshot for a pre-baseline term', async (t) => {
  const api = await start();
  t.after(() => api.close());
  const response = await api.approve();
  assert.equal(response.status, 201);
  assert.equal(response.body.studentCount, 83);
  assert.ok(api.statements.some((entry) => entry.sql.includes('billing.enrollment_snapshot_approved')));
});

test('Platform Admin cannot replace history with a manual snapshot for a covered term', async (t) => {
  const api = await start({ baselineDate: '2026-09-01', configuredTermStartDate: '2026-09-02' });
  t.after(() => api.close());
  const response = await api.approve('2026-09-02');
  assert.equal(response.status, 409);
  assert.match(response.body.error, /covered by enrollment history/i);
  assert.equal(api.statements.some((entry) => entry.sql.includes('insert into enrollment_billing_snapshots')), false);
});

test('an existing approved snapshot cannot be silently overwritten', async (t) => {
  const api = await start({ existingSnapshot: true });
  t.after(() => api.close());
  const response = await api.approve();
  assert.equal(response.status, 409);
  assert.match(response.body.error, /already exists/i);
});


test('snapshot approval requires an explicit official-register attestation', async (t) => {
  const api = await start();
  t.after(() => api.close());
  const response = await api.approve('2026-09-01', false);
  assert.equal(response.status, 400);
  assert.equal(api.statements.some((entry) => entry.sql.includes('insert into enrollment_billing_snapshots')), false);
});


test('Platform Admin can inspect the school's enrollment-history baseline', async (t) => {
  const api = await start({ baselineDate: '2026-12-15' });
  t.after(() => api.close());
  const response = await api.list();
  assert.equal(response.status, 200);
  assert.equal(response.body.baselineDate, '2026-12-15');
});
