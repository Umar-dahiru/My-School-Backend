/**
 * Convert an assessment record's total into a finite numeric score.
 * Missing records and SQL NULL totals remain missing; an actual zero stays zero.
 */
export function cumulativeScoreOrNull(record) {
  if (record?.total == null) return null;
  const score = Number(record.total);
  return Number.isFinite(score) ? score : null;
}
