import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHOOL_LOGIN_ERROR,
  getSchoolLoginMode,
  normalizeSchoolLoginIdentifier,
  toSchoolChoices,
} from '../src/utils/schoolLogin.js';

test('staff login accepts normalized email identifiers', () => {
  assert.deepEqual(normalizeSchoolLoginIdentifier('  Umar@Example.com '), {
    type: 'email',
    value: 'umar@example.com',
  });
});

test('local, international and +234 Nigerian mobile formats resolve to one identifier', () => {
  const expected = { type: 'phone', value: '08031234567' };
  assert.deepEqual(normalizeSchoolLoginIdentifier('0803 123 4567'), expected);
  assert.deepEqual(normalizeSchoolLoginIdentifier('2348031234567'), expected);
  assert.deepEqual(normalizeSchoolLoginIdentifier('+234 803 123 4567'), expected);
  assert.deepEqual(normalizeSchoolLoginIdentifier('002348031234567'), expected);
});

test('invalid login identifiers are rejected without revealing account existence', () => {
  assert.equal(normalizeSchoolLoginIdentifier('not-an-email-or-phone'), null);
  assert.equal(normalizeSchoolLoginIdentifier('12345'), null);
  assert.equal(SCHOOL_LOGIN_ERROR, 'Invalid email or password.');
});

test('school selection is empty, automatic or multi-school only after membership lookup', () => {
  assert.equal(getSchoolLoginMode([]), 'none');
  assert.equal(getSchoolLoginMode([{ membership_id: 'a', school_name: 'School A' }]), 'single');
  assert.equal(getSchoolLoginMode([
    { membership_id: 'a', school_name: 'School A' },
    { membership_id: 'b', school_name: 'School B' },
  ]), 'multiple');
});

test('multi-school choices expose only membership IDs and school names', () => {
  assert.deepEqual(toSchoolChoices([
    { membership_id: 'membership-a', school_name: 'School A', school_code: 'NXT-AAAAAA' },
    { membership_id: 'membership-b', school_name: 'School B', school_code: 'NXT-BBBBBB' },
  ]), [
    { membershipId: 'membership-a', schoolName: 'School A' },
    { membershipId: 'membership-b', schoolName: 'School B' },
  ]);
});
