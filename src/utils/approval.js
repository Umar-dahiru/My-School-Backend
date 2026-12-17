/**
 * SQL that keeps only results whose sheet has been approved.
 *
 *   `... where ${approvedOnly('a', '$4')}`
 *
 * `alias` is the assessments table alias, `flag` is a boolean query parameter
 * ("only approved results"). When the flag is false everything is kept.
 */
export function approvedOnly(alias, flag) {
  return `(
    exists (
      select 1
        from assessment_sheets approved_sheet
       where approved_sheet.class_id = ${alias}.class_id
         and approved_sheet.subject_id = ${alias}.subject_id
         and approved_sheet.academic_year = ${alias}.academic_year
         and approved_sheet.term = ${alias}.term
         and approved_sheet.status = 'approved'
    )
    or (
      ${flag}::boolean = false
      and not exists (
        select 1
          from assessment_sheets pending_sheet
         where pending_sheet.class_id = ${alias}.class_id
           and pending_sheet.subject_id = ${alias}.subject_id
           and pending_sheet.academic_year = ${alias}.academic_year
           and pending_sheet.term = ${alias}.term
           and pending_sheet.status <> 'approved'
           and exists (
             select 1 from assessments incomplete
              where incomplete.class_id = pending_sheet.class_id
                and incomplete.subject_id = pending_sheet.subject_id
                and incomplete.academic_year = pending_sheet.academic_year
                and incomplete.term = pending_sheet.term
                and (incomplete.ca1 is null or incomplete.ca2 is null
                     or incomplete.ca3 is null or incomplete.exam is null)
           )
      )
    )
  )`;
}
