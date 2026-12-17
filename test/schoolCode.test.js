import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSchoolCode,
  isValidSchoolCode,
  normalizeSchoolCode,
} from '../src/utils/schoolCode.js';

test('normalizes school codes without changing their structure', () => {
  assert.equal(normalizeSchoolCode('  nxt-a7k92p '), 'NXT-A7K92P');
  assert.equal(normalizeSchoolCode(null), '');
});

test('accepts only Nextech school code format', () => {
  assert.equal(isValidSchoolCode('NXT-A7K92P'), true);
  assert.equal(isValidSchoolCode('nxt-a7k92p'), true);
  assert.equal(isValidSchoolCode('NXT-123'), false);
  assert.equal(isValidSchoolCode('ABC-A7K92P'), false);
});

test('generates correctly formatted school code candidates', () => {
  for (let index = 0; index < 100; index += 1) {
    const code = generateSchoolCode();
    assert.match(code, /^NXT-[A-HJ-NP-Z2-9]{6}$/);
  }
});
