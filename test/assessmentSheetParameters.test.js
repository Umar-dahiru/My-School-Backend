import test from 'node:test';
import assert from 'node:assert/strict';
import { assessmentSheetInsertParams } from '../src/utils/sheetRules.js';

test('assessment sheet insert receives exactly six values in SQL placeholder order', () => {
  const input = {
    classId: '11111111-1111-4111-8111-111111111111',
    subjectId: '22222222-2222-4222-8222-222222222222',
    year: '2026/2027',
    term: 'First Term',
  };
  const schoolId = '33333333-3333-4333-8333-333333333333';
  const gradingConfig = { caCount: 3, caMarks: [10, 10, 10], examMarks: 70 };

  const params = assessmentSheetInsertParams(input, schoolId, gradingConfig);

  assert.equal(params.length, 6);
  assert.deepEqual(params, [
    schoolId,
    input.classId,
    input.subjectId,
    input.year,
    input.term,
    JSON.stringify(gradingConfig),
  ]);
});
