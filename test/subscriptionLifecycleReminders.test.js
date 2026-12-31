import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSubscriptionLifecycleReminders } from '../src/services/subscriptionLifecycleReminders.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

async function runAt(nowValue, subscription) {
  const inserts = [];
  const service = createSubscriptionLifecycleReminders({
    now: () => new Date(nowValue),
    runWithPlatformContext: async callback => callback(),
    runWithTenantContext: async (_schoolId, callback) => callback(),
    query: async (sql, params = []) => {
      if (sql.includes('select id from schools')) return { rows: [{ id: SCHOOL_ID }], rowCount: 1 };
      if (sql.includes('from school_memberships')) return { rows: [{ userId: ADMIN_ID }], rowCount: 1 };
      if (sql.includes('insert into school_notifications')) {
        inserts.push(params);
        return { rows: [], rowCount: 1 };
      }
      throw new Error('Unexpected query: ' + sql);
    },
    queryOne: async (sql) => {
      if (sql.includes('from school_subscriptions')) return subscription;
      throw new Error('Unexpected queryOne: ' + sql);
    },
  });
  const result = await service();
  return { result, inserts };
}

const paid = {
  status: 'active',
  endsAt: '2027-01-15T23:00:00.000Z',
  graceEndsAt: '2027-01-29T23:00:00.000Z',
};

test('daily reminder emits the seven-day warning once inside its Lagos-day window', async () => {
  const { result, inserts } = await runAt('2027-01-08T23:00:00.000Z', paid);
  assert.equal(result.notificationsCreated, 1);
  assert.equal(inserts[0][2], 'subscription_due');
  assert.match(inserts[0][5], /seven-days-before-end/);
});

test('due date, grace start and read-only each have separate in-app reminders', async () => {
  const due = await runAt('2027-01-14T23:00:00.000Z', paid);
  assert.equal(due.inserts[0][2], 'subscription_due');
  const grace = await runAt('2027-01-15T23:00:00.000Z', paid);
  assert.equal(grace.inserts[0][2], 'subscription_grace');
  const readOnly = await runAt('2027-01-29T23:00:00.000Z', paid);
  assert.equal(readOnly.inserts[0][2], 'subscription_read_only');
});

test('reminders are targeted to active school admins and tenant-deduplicated', async () => {
  const { inserts } = await runAt('2027-01-15T23:00:00.000Z', paid);
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0][0], SCHOOL_ID);
  assert.equal(inserts[0][1], ADMIN_ID);
  assert.match(inserts[0][5], /grace-start/);
});

test('a manually suspended school does not receive automated lifecycle reminders', async () => {
  const { result, inserts } = await runAt('2027-01-15T23:00:00.000Z', {
    ...paid, adminSuspendedAt: '2027-01-10T00:00:00.000Z',
  });
  assert.equal(result.notificationsCreated, 0);
  assert.equal(inserts.length, 0);
});


test('the scheduled Worker can insert/read notices but is not granted direct notice deletion', async () => {
  const migration = await readFile(new URL('../sql/migrations/20261231_subscription_renewal_lifecycle.sql', import.meta.url), 'utf8');
  assert.match(migration, /revoke delete on school_notifications from nextech_worker/i);
});
