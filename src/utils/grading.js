/**
 * Grade scale. To change the school's grading, edit this table only.
 * Each row is: [minimum total, grade letter, remark]
 */
const GRADE_SCALE = [
  [80, 'A', 'Excellent'],
  [70, 'B', 'Very Good'],
  [60, 'C', 'Good'],
  [50, 'D', 'Credit'],
  [40, 'E', 'Pass'],
  [0, 'F', 'Fail'],
];


export function gradeFor(total) {
  const [, grade, remark] = GRADE_SCALE.find(([minimum]) => total >= minimum);

  return { grade, remark };
}


/**
 * Short automatic comment used on report cards.
 */
export function commentFor(average) {
  if (average == null) return '';
  if (average >= 70) return 'Excellent performance. Keep it up.';
  if (average >= 50) return 'Good effort. Aim higher next term.';

  return 'Needs to work harder and seek extra help.';
}


/**
 * The grading key printed on report cards, built from the same table as the grades,
 * so the key can never disagree with the grades.
 * Returns [{ range: '80-100', grade: 'A', remark: 'Excellent' }, ...]
 */
export function gradeKey() {
  return GRADE_SCALE.map(([minimum, grade, remark], index) => {
    const maximum = index === 0 ? 100 : GRADE_SCALE[index - 1][0] - 1;

    return { range: `${minimum}-${maximum}`, grade, remark };
  });
}
