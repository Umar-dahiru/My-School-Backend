export const LEVELS = ['Nursery', 'Primary', 'JSS', 'SSS'];
const DEFAULT_GRADES = [
  { min: 80, grade: 'A', remark: 'Excellent' },
  { min: 70, grade: 'B', remark: 'Very Good' },
  { min: 60, grade: 'C', remark: 'Good' },
  { min: 50, grade: 'D', remark: 'Credit' },
  { min: 40, grade: 'E', remark: 'Pass' },
  { min: 0, grade: 'F', remark: 'Fail' },
];

// Retained as the historical fallback for records created before level-specific
// grading was introduced. New sheets use defaultGradingConfigForLevel().
export const DEFAULT_GRADING_CONFIG = Object.freeze({
  version: 1, caCount: 3, caMarks: [10, 10, 10], examMarks: 70, grades: DEFAULT_GRADES,
});

export const DEFAULT_LEVEL_GRADING_CONFIGS = Object.freeze({
  Nursery: Object.freeze({ version: 1, caCount: 3, caMarks: [15, 15, 10], examMarks: 60, grades: DEFAULT_GRADES }),
  Primary: Object.freeze({ version: 1, caCount: 3, caMarks: [15, 15, 10], examMarks: 60, grades: DEFAULT_GRADES }),
  JSS: Object.freeze({ version: 1, caCount: 3, caMarks: [10, 10, 10], examMarks: 70, grades: DEFAULT_GRADES }),
  SSS: Object.freeze({ version: 1, caCount: 3, caMarks: [10, 10, 10], examMarks: 70, grades: DEFAULT_GRADES }),
});

export function defaultGradingConfigForLevel(level) {
  return structuredClone(DEFAULT_LEVEL_GRADING_CONFIGS[level] || DEFAULT_GRADING_CONFIG);
}

export function defaultLevelConfigs() {
  return Object.fromEntries(LEVELS.map((level) => [level, defaultGradingConfigForLevel(level)]));
}

export function validateLevelConfig(input) {
  if (!input || !Number.isInteger(input.caCount) || input.caCount < 0 || input.caCount > 3) {
    throw new Error('CA count must be between 0 and 3.');
  }
  if (!Array.isArray(input.caMarks) || input.caMarks.length !== 3 || input.caMarks.some((n, i) => !Number.isInteger(n) || n < 0 || n > 100 || (i < input.caCount && n < 1))) {
    throw new Error('Enter valid whole-number maximum marks for each enabled CA.');
  }
  if (!Number.isInteger(input.examMarks) || input.examMarks < 1 || input.examMarks > 100) {
    throw new Error('Exam maximum must be between 1 and 100.');
  }
  const total = input.examMarks + input.caMarks.slice(0, input.caCount).reduce((a, b) => a + b, 0);
  if (total !== 100) throw new Error(`CA and exam maximum marks must add up to 100 (currently ${total}).`);
  if (!Array.isArray(input.grades) || input.grades.length !== 6) throw new Error('Exactly six grade bands are required (A to F).');
  const grades = input.grades.map((g) => ({ min: Number(g.min), grade: String(g.grade), remark: String(g.remark).trim() }));
  const expected = ['A', 'B', 'C', 'D', 'E', 'F'];
  if (grades.some((g, i) => g.grade !== expected[i] || !Number.isInteger(g.min) || g.min < 0 || g.min > 100 || !g.remark || g.remark.length > 40)) {
    throw new Error('Grades must be A, B, C, D, E and F with valid minimum marks and remarks.');
  }
  if (grades[0].min !== 80 || grades[5].min !== 0 || grades.some((g, i) => i && grades[i - 1].min <= g.min)) {
    throw new Error('Grade minimums must descend from A to F, with A starting at 80 and F at 0.');
  }
  return { version: 1, caCount: input.caCount, caMarks: input.caMarks, examMarks: input.examMarks, grades };
}


// Resolve the class level and its current configuration inside the caller's
// transaction. The returned object is copied so later settings edits cannot
// mutate an in-flight assessment sheet.
export async function loadGradingConfigForClass(client, classId) {
  const { rows: [classRow] } = await client.query(
    'select level from classes where id = $1',
    [classId]
  );

  if (!classRow) throw new Error('Class not found.');

  const { rows: [saved] } = await client.query(
    'select config from grading_level_settings where level = $1',
    [classRow.level]
  );

  const config = validateLevelConfig(saved?.config || defaultGradingConfigForLevel(classRow.level));
  return { level: classRow.level, config: structuredClone(config) };
}

// Existing records predate configurable grading. Their migration snapshot
// intentionally remains the former live workflow: three CA columns at 10
// marks each and an examination at 70 marks.
export const LEGACY_GRADING_CONFIG = Object.freeze({
  version: 1,
  caCount: 3,
  caMarks: [10, 10, 10],
  examMarks: 70,
  grades: [
    { min: 80, grade: 'A', remark: 'Excellent' },
    { min: 70, grade: 'B', remark: 'Very Good' },
    { min: 60, grade: 'C', remark: 'Good' },
    { min: 50, grade: 'D', remark: 'Credit' },
    { min: 40, grade: 'E', remark: 'Pass' },
    { min: 0, grade: 'F', remark: 'Fail' },
  ],
});


export function scoreMaxima(config) {
  return {
    ca1: config.caCount >= 1 ? config.caMarks[0] : 0,
    ca2: config.caCount >= 2 ? config.caMarks[1] : 0,
    ca3: config.caCount >= 3 ? config.caMarks[2] : 0,
    exam: config.examMarks,
  };
}

export function scoreValidationMessage(records, config, { allowNull = false } = {}) {
  const maxima = scoreMaxima(config);
  for (const record of records) {
    for (const [field, maximum] of Object.entries(maxima)) {
      const value = record[field] ?? null;
      if (value === null && allowNull) continue;
      if (!Number.isInteger(value) || value < 0 || value > maximum) {
        return `${field.toUpperCase()} maximum is ${maximum} for this assessment sheet.`;
      }
    }
  }
  return null;
}
