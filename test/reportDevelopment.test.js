import test from 'node:test';
import assert from 'node:assert/strict';
import { DEVELOPMENT_TRAITS, REPORT_TEMPLATE_TRAITS, mergeDevelopmentSettings } from '../src/utils/reportDevelopment.js';

test('development master catalog contains exactly fourteen unique traits', () => {
  const all = [...DEVELOPMENT_TRAITS.affective, ...DEVELOPMENT_TRAITS.psychomotor];
  assert.equal(all.length, 14);
  assert.equal(new Set(all.map(item => item.id)).size, 14);
});

test('Coming Kings sample uses its approved behavior and skills traits', () => {
  assert.deepEqual(REPORT_TEMPLATE_TRAITS.comingKings.affective, ['punctuality', 'neatness', 'cooperation', 'responsibility']);
  assert.deepEqual(REPORT_TEMPLATE_TRAITS.comingKings.psychomotor, ['handwriting', 'communication', 'sports', 'creativity']);
  const settings = mergeDevelopmentSettings({ ratingScale: [{ score: 5, label: 'Excellent' }] }, 'comingKings');
  assert.deepEqual(settings.affectiveTraits.map(item => item.id), REPORT_TEMPLATE_TRAITS.comingKings.affective);
  assert.deepEqual(settings.psychomotorTraits.map(item => item.id), REPORT_TEMPLATE_TRAITS.comingKings.psychomotor);
  assert.deepEqual(settings.ratingScale, [{ score: 5, label: 'Excellent' }]);
});

test('Citadel sample uses its approved behavior and skills traits', () => {
  assert.deepEqual(REPORT_TEMPLATE_TRAITS.citadelDemo.affective, ['punctuality', 'neatness', 'honesty', 'self_control', 'reliability', 'politeness']);
  assert.deepEqual(REPORT_TEMPLATE_TRAITS.citadelDemo.psychomotor, ['handwriting', 'crafts', 'drawing', 'sports']);
  const settings = mergeDevelopmentSettings(null, 'citadelDemo');
  assert.deepEqual(settings.affectiveTraits.map(item => item.id), REPORT_TEMPLATE_TRAITS.citadelDemo.affective);
  assert.deepEqual(settings.psychomotorTraits.map(item => item.id), REPORT_TEMPLATE_TRAITS.citadelDemo.psychomotor);
});
