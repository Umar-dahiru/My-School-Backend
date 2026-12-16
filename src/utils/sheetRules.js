/**
 * Rules for a score sheet (one class, one subject, one term).
 *
 * Status of a sheet:
 *   not_started  nothing saved yet (no sheet record)
 *   draft        a teacher is still working, scores can be incomplete
 *   submitted    submitted and waiting for the administrator
 *   approved     accepted, results are final
 *   returned     sent back to the teacher to fix
 */
export const SCORE_FIELDS = ['ca1', 'ca2', 'ca3', 'exam'];
export const SCORE_MAX = { ca1: 10, ca2: 10, ca3: 10, exam: 70 };

export const STATUS_LABELS = {
  not_started: 'Not started',
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  returned: 'Returned for correction',
};


/** Can scores be typed in normally? (Locked sheets can only be changed as a recorded correction.) */
export function isOpenForEntry(status) {
  return !status || status === 'draft' || status === 'returned' || status === 'not_started';
}


/** A sheet is still "awaiting completion" until it has been submitted. */
export function isAwaitingCompletion(status) {
  return isOpenForEntry(status);
}


/**
 * Status after a submit. Administrators approve their own entries. Incomplete teacher
 * submissions are forced into the administrator review queue by the caller.
 */
export function statusAfterSubmit({ role, requireApproval }) {
  return role === 'admin' || !requireApproval ? 'approved' : 'submitted';
}


/** Names of students who still lack one or more of the four scores. */
export function findIncomplete(students, records) {
  const byStudent = new Map(records.map((record) => [record.studentId, record]));

  return students.filter((student) => {
    const record = byStudent.get(student.id);

    return !record || SCORE_FIELDS.some((field) => !Number.isInteger(record[field]));
  });
}


/** Did any of the four scores change? `before` may be missing (a first entry). */
export function scoresChanged(before, after) {
  const value = (score) => score == null ? null : Number(score);
  return Boolean(before) && SCORE_FIELDS.some((field) => value(before[field]) !== value(after[field]));
}


export function describeNames(people, limit = 4) {
  const names = people.slice(0, limit).map((person) => person.name || person.full_name);

  return names.join(', ') + (people.length > limit ? ` (+${people.length - limit} more)` : '');
}


/** Build the six SQL bind values for creating or opening an assessment sheet. */
export function assessmentSheetInsertParams(input, schoolId, gradingConfig) {
  return [
    schoolId,
    input.classId,
    input.subjectId,
    input.year,
    input.term,
    JSON.stringify(gradingConfig),
  ];
}
