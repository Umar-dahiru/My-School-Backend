import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutSchema } from '../src/routes/reportSettings.js';

test('report-card layout accepts the supported school templates', () => {
  for (const template of ['classic', 'modern', 'minimal', 'compact', 'ledger', 'nursery']) {
    assert.equal(layoutSchema.parse({ template }).template, template);
  }
});

test('report-card layout accepts density and column controls and preserves section toggles', () => {
  assert.throws(() => layoutSchema.parse({ template: 'unknown' }));
  const parsed = layoutSchema.parse({ template: 'modern', density: 'fit-one-page', columnLayout: 'two-column', header: false, subjectResults: true });
  assert.equal(parsed.density, 'fit-one-page');
  assert.equal(parsed.columnLayout, 'two-column');
  assert.equal(parsed.header, false);
  assert.equal(parsed.subjectResults, true);
  assert.throws(() => layoutSchema.parse({ density: 'tiny' }));
  assert.throws(() => layoutSchema.parse({ columnLayout: 'three-column' }));
});
