import test from 'node:test';
import assert from 'node:assert/strict';
import { amountsMatchToMinorUnit, toMinorUnits } from '../src/utils/money.js';

test('converts numeric and database-string amounts to integer minor units', () => {
  assert.equal(toMinorUnits(125), 12500);
  assert.equal(toMinorUnits('125.40'), 12540);
  assert.equal(toMinorUnits(0), 0);
});

test('compares monetary amounts at the minor-unit boundary', () => {
  assert.equal(amountsMatchToMinorUnit(2500, '2500.00'), true);
  assert.equal(amountsMatchToMinorUnit(2500, '2500.01'), false);
  assert.equal(amountsMatchToMinorUnit(10.1, '10.10'), true);
});

test('rejects non-finite and negative monetary values', () => {
  for (const value of [NaN, Infinity, -1, '-0.01', 'not-money', '', null, true, 1.005, '1.005']) {
    assert.throws(() => toMinorUnits(value), TypeError);
  }
});
