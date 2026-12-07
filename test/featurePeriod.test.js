import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFeaturePeriod } from '../src/utils/featurePeriod.js';

test('uses a complete explicitly requested academic period', () => {
  assert.deepEqual(
    resolveFeaturePeriod(
      { academicYear: '2026/2027', term: 'Second Term' },
      { academicYear: '2025/2026', term: 'First Term' }
    ),
    { academicYear: '2026/2027', term: 'Second Term' }
  );
});

test('fills a partially requested period from school settings', () => {
  assert.deepEqual(
    resolveFeaturePeriod(
      { academicYear: '2026/2027' },
      { academicYear: '2025/2026', term: 'Third Term' }
    ),
    { academicYear: '2026/2027', term: 'Third Term' }
  );
});

test('uses school settings when no period is requested', () => {
  assert.deepEqual(
    resolveFeaturePeriod({}, { academicYear: '2026/2027', term: 'First Term' }),
    { academicYear: '2026/2027', term: 'First Term' }
  );
});

test('denies resolution when settings are missing or incomplete', () => {
  assert.equal(resolveFeaturePeriod({}, null), null);
  assert.equal(resolveFeaturePeriod({}, {}), null);
  assert.equal(resolveFeaturePeriod({}, { academicYear: '2026/2027' }), null);
  assert.equal(resolveFeaturePeriod({}, { term: 'First Term' }), null);
});

test('blank requested values fall back to configured values', () => {
  assert.deepEqual(
    resolveFeaturePeriod(
      { academicYear: '   ', term: '' },
      { academicYear: '2026/2027', term: 'First Term' }
    ),
    { academicYear: '2026/2027', term: 'First Term' }
  );
});
