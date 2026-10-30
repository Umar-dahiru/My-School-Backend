export const LEVELS = ['Nursery', 'Primary', 'JSS', 'SSS'];
export const DEFAULT_GRADING_CONFIG = Object.freeze({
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

export function defaultLevelConfigs() {
  return Object.fromEntries(LEVELS.map((level) => [level, structuredClone(DEFAULT_GRADING_CONFIG)]));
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
