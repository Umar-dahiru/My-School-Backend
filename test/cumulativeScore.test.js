import test from 'node:test';
import assert from 'node:assert/strict';
import { cumulativeScoreOrNull } from '../src/utils/cumulativeScore.js';

test('missing assessment records remain null rather than becoming zero', () => {
  assert.equal(cumulativeScoreOrNull(null), null);
  assert.equal(cumulativeScoreOrNull(undefined), null);
});

test('SQL NULL totals remain missing rather than becoming zero', () => {
  assert.equal(cumulativeScoreOrNull({ total: null }), null);
});

test('a legitimate numeric zero remains a valid score', () => {
  assert.equal(cumulativeScoreOrNull({ total: 0 }), 0);
  assert.equal(cumulativeScoreOrNull({ total: '0' }), 0);
});

test('numeric assessment totals are converted to numbers', () => {
  assert.equal(cumulativeScoreOrNull({ total: '74.5' }), 74.5);
});

test('invalid or non-finite totals remain missing', () => {
  assert.equal(cumulativeScoreOrNull({ total: 'not-a-score' }), null);
  assert.equal(cumulativeScoreOrNull({ total: Infinity }), null);
});
