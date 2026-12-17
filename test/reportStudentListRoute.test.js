import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('report student list route declares the allowed terms used by its validator', () => {
  const reports = read('../src/routes/reports.js');
  assert.match(reports, /const TERMS = \['First Term', 'Second Term', 'Third Term'\]/);
  assert.match(reports, /term: z\.enum\(TERMS\)\.optional\(\)/);
});

