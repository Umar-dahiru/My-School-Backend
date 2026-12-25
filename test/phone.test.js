import test from 'node:test';
import assert from 'node:assert/strict';
import { firstPhone, normalizePhone, parsePhoneList, toInternational } from '../src/utils/phone.js';

test('local, 234 and +234 forms normalize to the same Nigerian mobile number', () => {
  const expected = '08031234567';
  assert.equal(normalizePhone('0803 123 4567'), expected);
  assert.equal(normalizePhone('2348031234567'), expected);
  assert.equal(normalizePhone('+234 803 123 4567'), expected);
  assert.equal(normalizePhone('002348031234567'), expected);
});

test('invalid or non-Nigerian numbers are rejected', () => {
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('+1 202 555 0100'), null);
  assert.equal(normalizePhone(''), null);
});

test('phone-list parsing deduplicates equivalent international formats', () => {
  const parsed = parsePhoneList('0803 123 4567, +2348031234567, 2348031234567');
  assert.deepEqual(parsed.valid, ['08031234567']);
  assert.deepEqual(parsed.invalid, []);
});

test('firstPhone and international formatting preserve one canonical identity', () => {
  assert.equal(firstPhone('invalid / +234 803 123 4567'), '08031234567');
  assert.equal(toInternational('0803 123 4567'), '2348031234567');
});
