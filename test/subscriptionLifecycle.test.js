import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addLagosCalendarDays,
  lagosMidnightUtc,
  resolveSubscriptionLifecycle,
  SUBSCRIPTION_LIFECYCLE_TIME_ZONE,
} from '../src/utils/subscriptionLifecycle.js';

const base = {
  status: 'active',
  tierCode: 'tier_2',
  endsAt: '2027-01-15T23:00:00.000Z',
  graceEndsAt: '2027-01-29T23:00:00.000Z',
};

test('trial is writable until the exact 14-day trial boundary', () => {
  const trial = { ...base, status: 'trial', trialEndsAt: '2027-01-15T10:30:00.000Z', endsAt: null };
  assert.equal(resolveSubscriptionLifecycle(trial, '2027-01-15T10:29:59.999Z').state, 'trial');
  assert.equal(resolveSubscriptionLifecycle(trial, '2027-01-15T10:30:00.000Z').state, 'grace');
  assert.equal(resolveSubscriptionLifecycle(trial, '2027-01-15T10:30:00.000Z').writeAllowed, true);
});

test('paid subscription is active before the seven-day warning boundary', () => {
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-08T22:59:59.999Z').state, 'active');
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-08T23:00:00.000Z').state, 'due_soon');
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-08T23:00:00.000Z').writeAllowed, true);
});

test('due-soon remains fully writable through the paid period end', () => {
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-15T22:59:59.999Z').state, 'due_soon');
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-15T22:59:59.999Z').writeAllowed, true);
});

test('grace starts at period end and remains fully writable for fourteen days', () => {
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-15T23:00:00.000Z').state, 'grace');
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-29T22:59:59.999Z').state, 'grace');
  assert.equal(resolveSubscriptionLifecycle(base, '2027-01-29T22:59:59.999Z').writeAllowed, true);
});

test('read-only begins at the exact grace-end boundary without deleting data', () => {
  const access = resolveSubscriptionLifecycle(base, '2027-01-29T23:00:00.000Z');
  assert.equal(access.state, 'read_only');
  assert.equal(access.writeAllowed, false);
  assert.equal(access.tierCode, 'tier_2');
  assert.equal(access.readOnlyAt, '2027-01-29T23:00:00.000Z');
});

test('Lagos midnight boundaries are independent of the test machine timezone', () => {
  assert.equal(SUBSCRIPTION_LIFECYCLE_TIME_ZONE, 'Africa/Lagos');
  assert.equal(lagosMidnightUtc('2027-01-01').toISOString(), '2026-12-31T23:00:00.000Z');
  assert.equal(addLagosCalendarDays(new Date('2026-12-31T23:00:00.000Z'), 14).toISOString(), '2027-01-14T23:00:00.000Z');
});

test('manual suspension preserves safe read-only state dates', () => {
  const access = resolveSubscriptionLifecycle({ ...base, adminSuspendedAt: '2027-01-10T00:00:00.000Z' }, '2027-01-11T00:00:00.000Z');
  assert.equal(access.state, 'suspended');
  assert.equal(access.writeAllowed, false);
  assert.equal(access.readOnlyAt, base.endsAt);
});
