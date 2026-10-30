import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GRADING_CONFIG,
  DEFAULT_LEVEL_GRADING_CONFIGS,
  defaultGradingConfigForLevel,
  LEVELS,
  scoreMaxima,
  scoreValidationMessage,
  validateLevelConfig,
} from './gradingConfig.js';

const configurations = {
  Nursery: { caCount: 3, caMarks: [15, 15, 15], examMarks: 55 },
  Primary: { caCount: 3, caMarks: [15, 15, 15], examMarks: 55 },
  JSS: { caCount: 3, caMarks: [10, 10, 10], examMarks: 70 },
  SSS: { caCount: 3, caMarks: [10, 10, 10], examMarks: 70 },
};

test('the four school levels use the school-approved 100-mark grading structures', () => {
  assert.deepEqual(Object.keys(configurations), LEVELS);
  for (const level of LEVELS) {
    assert.deepEqual(
      { caCount: DEFAULT_LEVEL_GRADING_CONFIGS[level].caCount, caMarks: DEFAULT_LEVEL_GRADING_CONFIGS[level].caMarks, examMarks: DEFAULT_LEVEL_GRADING_CONFIGS[level].examMarks },
      configurations[level]
    );
  }
  for (const level of LEVELS) {
    const config = validateLevelConfig(defaultGradingConfigForLevel(level));
    const maxima = scoreMaxima(config);
    assert.equal(Object.values(maxima).reduce((sum, value) => sum + value, 0), 100);
    assert.equal(scoreValidationMessage([{ ca1: maxima.ca1, ca2: maxima.ca2, ca3: maxima.ca3, exam: maxima.exam }], config), null);

    const activeField = Object.entries(maxima).find(([, maximum]) => maximum > 0);
    const invalidRecord = { ca1: maxima.ca1, ca2: maxima.ca2, ca3: maxima.ca3, exam: maxima.exam };
    invalidRecord[activeField[0]] += 1;
    assert.match(scoreValidationMessage([invalidRecord], config), new RegExp(activeField[0].toUpperCase()));
  }
});

test('disabled CA columns have a maximum of zero', () => {
  const config = validateLevelConfig({
    ...structuredClone(DEFAULT_GRADING_CONFIG),
    caCount: 0,
    caMarks: [0, 0, 0],
    examMarks: 100,
  });
  assert.deepEqual(scoreMaxima(config), { ca1: 0, ca2: 0, ca3: 0, exam: 100 });
  assert.equal(scoreValidationMessage([{ ca1: 0, ca2: 0, ca3: 0, exam: 100 }], config), null);
  assert.match(
    scoreValidationMessage([{ ca1: 1, ca2: 0, ca3: 0, exam: 99 }], config),
    /CA1 maximum is 0/
  );
});

test('Primary score limits are enforced independently for each component', () => {
  const config = validateLevelConfig({
    ...structuredClone(DEFAULT_GRADING_CONFIG),
    ...configurations.Primary,
  });
  assert.equal(scoreValidationMessage([{ ca1: 15, ca2: 15, ca3: 15, exam: 55 }], config), null);
  assert.match(
    scoreValidationMessage([{ ca1: 16, ca2: 15, ca3: 15, exam: 54 }], config),
    /CA1 maximum is 15/
  );
  assert.match(
    scoreValidationMessage([{ ca1: 15, ca2: 15, ca3: 15, exam: 56 }], config),
    /EXAM maximum is 55/
  );
});

test('drafts may leave score fields blank while enabled scores still obey limits', () => {
  const config = validateLevelConfig({
    ...structuredClone(DEFAULT_GRADING_CONFIG),
    ...configurations.JSS,
  });
  assert.equal(
    scoreValidationMessage([{ ca1: 8, ca2: null, ca3: undefined, exam: null }], config, { allowNull: true }),
    null
  );
  assert.match(
    scoreValidationMessage([{ ca1: 11, ca2: null, ca3: null, exam: null }], config, { allowNull: true }),
    /CA1 maximum is 10/
  );
});

test('grading configurations must total exactly 100', () => {
  assert.throws(() => validateLevelConfig({
    ...structuredClone(DEFAULT_GRADING_CONFIG),
    caCount: 2,
    caMarks: [20, 20, 0],
    examMarks: 70,
  }), /must add up to 100/);
});
