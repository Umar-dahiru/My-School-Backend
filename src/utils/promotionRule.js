/**
 * Promotion recommendation for one student.
 *
 *   average         the student's average for the session (null when there are no results)
 *   attendanceRate  percent present or late (null when there is no attendance)
 *   passMark        average needed to be promoted (Settings)
 *   minAttendance   lowest acceptable attendance in percent, 0 = ignore attendance (Settings)
 *
 * Results:
 *   promote   average is at or above the pass mark (and attendance is fine)
 *   review    just below the pass mark (within 5 points), or attendance is too low
 *   repeat    well below the pass mark
 *   no_data   there are no results to judge
 *
 * It is only a suggestion. The administrator decides who is promoted.
 */
export const REVIEW_BAND = 5;

export function recommend({ average, attendanceRate, passMark, minAttendance }) {
  if (average == null) {
    return { recommendation: 'no_data', reasons: ['No approved results for this session'] };
  }

  const reasons = [];
  const attendanceMissing = minAttendance > 0 && attendanceRate == null;
  const lowAttendance = minAttendance > 0 && attendanceRate != null && attendanceRate < minAttendance;

  if (attendanceMissing) {
    reasons.push('Attendance data is unavailable; manual review is required');
  } else if (lowAttendance) {
    reasons.push(`Attendance ${attendanceRate}% is below ${minAttendance}%`);
  }

  if (average >= passMark) {
    reasons.unshift(`Average ${average} meets the pass mark of ${passMark}`);

    return { recommendation: lowAttendance || attendanceMissing ? 'review' : 'promote', reasons };
  }

  if (average >= passMark - REVIEW_BAND) {
    reasons.unshift(`Average ${average} is just below the pass mark of ${passMark}`);

    return { recommendation: 'review', reasons };
  }

  reasons.unshift(`Average ${average} is below the pass mark of ${passMark}`);

  return { recommendation: 'repeat', reasons };
}


/** The dates of a session such as "2026/2027": 1 September to 31 August. */
export function sessionDates(academicYear) {
  const match = /^(\d{4})\/(\d{4})$/.exec(String(academicYear));

  if (!match) return null;

  return { from: `${match[1]}-09-01`, to: `${match[2]}-08-31` };
}
