/**
 * SQL that keeps only results whose sheet has been approved.
 *
 *   `... where ${approvedOnly('a', '$4')}`
 *
 * `alias` is the assessments table alias, `flag` is a boolean query parameter
 * ("only approved results"). When the flag is false everything is kept.
 */
export function approvedOnly(alias, flag) {
  return `(${flag}::boolean = false or exists (
      select 1
        from assessment_sheets sh
       where sh.class_id = ${alias}.class_id
         and sh.subject_id = ${alias}.subject_id
         and sh.academic_year = ${alias}.academic_year
         and sh.term = ${alias}.term
         and sh.status = 'approved'))`;
}
