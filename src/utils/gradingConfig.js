import { query, currentTenantId } from '../db.js';

const DEFAULT_GRADE_COLORS = ['#15803d', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#991b1b'];

export const DEFAULT_GRADING_CONFIG = Object.freeze({
  version: 1,
  caCount: 3,
  caMarks: [10, 10, 10],
  examMarks: 70,
  grades: [
    { min: 80, grade: 'A', remark: 'Excellent', color: DEFAULT_GRADE_COLORS[0] },
    { min: 70, grade: 'B', remark: 'Very Good', color: DEFAULT_GRADE_COLORS[1] },
    { min: 60, grade: 'C', remark: 'Good', color: DEFAULT_GRADE_COLORS[2] },
    { min: 50, grade: 'D', remark: 'Credit', color: DEFAULT_GRADE_COLORS[3] },
    { min: 40, grade: 'E', remark: 'Pass', color: DEFAULT_GRADE_COLORS[4] },
    { min: 0, grade: 'F', remark: 'Fail', color: DEFAULT_GRADE_COLORS[5] },
  ],
});

export function defaultLevelConfigs(levels = []) {
  return Object.fromEntries(levels.map((level) => [level, structuredClone(DEFAULT_GRADING_CONFIG)]));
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
  const grades = input.grades.map((g, index) => ({ min: Number(g.min), grade: String(g.grade), remark: String(g.remark).trim(), color: /^#[0-9a-fA-F]{6}$/.test(g.color || '') ? g.color : DEFAULT_GRADE_COLORS[index] }));
  const expected = ['A', 'B', 'C', 'D', 'E', 'F'];
  if (grades.some((g, i) => g.grade !== expected[i] || !Number.isInteger(g.min) || g.min < 0 || g.min > 100 || !g.remark || g.remark.length > 40)) {
    throw new Error('Grades must be A, B, C, D, E and F with valid minimum marks and remarks.');
  }
  if (grades[0].min !== 80 || grades[5].min !== 0 || grades.some((g, i) => i && grades[i - 1].min <= g.min)) {
    throw new Error('Grade minimums must descend from A to F, with A starting at 80 and F at 0.');
  }
  return { version: 1, caCount: input.caCount, caMarks: input.caMarks, examMarks: input.examMarks, grades };
}


/** Load the configured scale for a level, falling back to the built-in defaults. */
export async function getLevelGradingConfig(level, client = null) {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to load grading configuration.');
  const run = client
    ? (sql, params) => client.query(sql, params)
    : query;
  const result = await run(
    'select config from grading_level_settings where school_id = $1 and level = $2',
    [schoolId, level]
  );
  const saved = result.rows[0]?.config;
  return saved ? validateLevelConfig(saved) : structuredClone(DEFAULT_GRADING_CONFIG);
}

/** Grade a mark using the exact scale saved for the student's education level. */
export function gradeForConfig(total, config = DEFAULT_GRADING_CONFIG) {
  if (total == null || !Number.isFinite(Number(total))) return { grade: '-', remark: '-' };
  const score = Number(total);
  const row = config.grades.find((grade) => score >= grade.min) || config.grades.at(-1);
  return { grade: row.grade, remark: row.remark, color: row.color || null };
}

/** Build the printable grade key from the same configuration used for grading. */
export function gradeKeyForConfig(config = DEFAULT_GRADING_CONFIG) {
  return config.grades.map((grade, index) => ({
    range: `${grade.min}-${index === 0 ? 100 : config.grades[index - 1].min - 1}`,
    grade: grade.grade,
    remark: grade.remark,
    color: grade.color || DEFAULT_GRADE_COLORS[index],
  }));
}

/** Validate stored score fields against the configured CA and examination maxima. */
export function validateScoreRecord(record, config, { draft = false, allowMissing = false } = {}) {
  const errors = [];
  for (let index = 0; index < 3; index += 1) {
    const field = `ca${index + 1}`;
    const value = record[field];
    const enabled = index < config.caCount;
    if (value == null && (draft || (allowMissing && enabled))) continue;
    if (!Number.isInteger(value) || value < 0) {
      errors.push(`${field.toUpperCase()} must be a whole number of 0 or more.`);
      continue;
    }
    const maximum = enabled ? config.caMarks[index] : 0;
    if (value > maximum) errors.push(`${field.toUpperCase()} maximum is ${maximum}.`);
  }
  const exam = record.exam;
  if (!(exam == null && (draft || allowMissing))) {
    if (!Number.isInteger(exam) || exam < 0 || exam > config.examMarks) {
      errors.push(`Exam maximum is ${config.examMarks}.`);
    }
  }
  return errors;
}
