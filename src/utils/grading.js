/**
 * Resolve a grade from the grading snapshot stored on the assessment sheet.
 * The fallback is retained for non-sheet summaries that still use the
 * school's original A-F scale.
 */
const DEFAULT_GRADE_SCALE = [
  [80, 'A', 'Excellent'],
  [70, 'B', 'Very Good'],
  [60, 'C', 'Good'],
  [50, 'D', 'Credit'],
  [40, 'E', 'Pass'],
  [0, 'F', 'Fail'],
];

function gradeRows(config) {
  return Array.isArray(config?.grades) && config.grades.length
    ? config.grades.map((row) => [Number(row.min), row.grade, row.remark])
    : DEFAULT_GRADE_SCALE;
}

export function gradeFor(total, config = null) {
  const score = Number(total);
  const found = gradeRows(config).find(([minimum]) => score >= minimum);
  const [, grade, remark] = found || DEFAULT_GRADE_SCALE.at(-1);
  return { grade, remark };
}

export function commentFor(average) {
  if (average == null) return '';
  if (average >= 70) return 'Excellent performance. Keep it up.';
  if (average >= 50) return 'Good effort. Aim higher next term.';
  return 'Needs to work harder and seek extra help.';
}

export function gradeKey(config = null) {
  const scale = gradeRows(config);
  return scale.map(([minimum, grade, remark], index) => {
    const maximum = index === 0 ? 100 : scale[index - 1][0] - 1;
    return { range: `${minimum}-${maximum}`, grade, remark };
  });
}
