import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const reportsRoute = await readFile(new URL('../src/routes/reports.js', import.meta.url), 'utf8');

test('classroom report data exposes unrounded average and the configured school grading bands', () => {
  assert.match(reportsRoute, /const average = complete \? recordedTotal \/ enrolled\.size : null/);
  assert.match(reportsRoute, /unroundedAverage: average/);
  assert.match(reportsRoute, /gradingBands: \(records\.find\(record => record\.gradingConfig\)\?\.gradingConfig \|\| fallbackGradingConfig\)\.grades/);
});
