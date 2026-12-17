import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutSchema } from '../src/routes/reportSettings.js';

test('report-card layout accepts the supported school templates', () => {
  for (const template of ['classic', 'modern', 'minimal', 'compact']) {
    assert.equal(layoutSchema.parse({ template }).template, template);
  }
});

test('report-card layout rejects unknown templates and preserves section toggles', () => {
  assert.throws(() => layoutSchema.parse({ template: 'unknown' }));
  const parsed = layoutSchema.parse({ template: 'modern', header: false, subjectResults: true });
  assert.equal(parsed.header, false);
  assert.equal(parsed.subjectResults, true);
});
