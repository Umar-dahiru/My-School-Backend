import { query, queryOne } from '../db.js';


// Today's date in Nigeria (YYYY-MM-DD).
const todayInLagos = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

// Some screens call the senior level "SS"; the database uses "SSS".
export const canonicalLevel = (level) => (level === 'SS' ? 'SSS' : level);

export const DEFAULT_HEADER = {
  title: 'STUDENT REPORT CARD',
  motto: '',
  phone: '',
  email: '',
  showLogo: true,
};


/**
 * Everything a printed report card needs besides the scores:
 * header settings, term dates, next term's fees for this level, the principal's
 * signature for this level, and each student's attendance for the term.
 */
export async function loadReportExtras({ classId, level, year, term, studentIds }) {
  const levelKey = canonicalLevel(level);

  const header = (await queryOne(
    `select report_title as title, motto, phone, email, show_logo as "showLogo"
       from report_header where id = 1`
  )) || DEFAULT_HEADER;

  const saved = await queryOne(
    `select term_begins::text      as "termBegins",
            school_closes::text    as "schoolCloses",
            next_term_begins::text as "nextTermBegins",
            notice
       from report_periods
      where academic_year = $1 and term = $2`,
    [year, term]
  );

  // The resumption date saved in Settings still applies to the current term.
  const settings = await queryOne(
    `select academic_year as year, current_term as term, next_term_begins::text as "nextTermBegins"
       from settings`
  );

  const isCurrent = settings?.year === year && settings?.term === term;

  const period = {
    termBegins: saved?.termBegins || null,
    schoolCloses: saved?.schoolCloses || null,
    nextTermBegins: saved?.nextTermBegins || (isCurrent ? settings?.nextTermBegins : null) || null,
    notice: saved?.notice || '',
  };

  const fee = (await queryOne(
    `select amount::float8 as amount, note
       from report_fees
      where academic_year = $1 and term = $2 and level = $3`,
    [year, term, levelKey]
  )) || { amount: null, note: '' };

  const signatureRow = await queryOne(
    `select principal_name as name, signature as image
       from report_level_signatures where level = $1`,
    [levelKey]
  );

  const principalFallback = (await queryOne('select principal from settings'))?.principal || 'The Principal';

  const signature = {
    name: signatureRow?.name || principalFallback,
    image: signatureRow?.image || '',
  };

  const layoutRow = await queryOne(
    'select sections from report_level_layouts where level = $1',
    [levelKey]
  );
  const savedLayout = layoutRow?.sections || {};
  const layout = {
    header: true,
    studentInfo: true,
    subjectResults: true,
    subjectSummary: true,
    attendanceSummary: false,
    gradeKey: false,
    schoolSummary: true,
    classTeacherComment: true,
    headTeacherComment: false,
    principalComment: true,
    principalSignature: true,
    ...savedLayout,
    // School summary is enabled by default for existing section configurations.
    schoolSummary: savedLayout.schoolSummary ?? true,
  };
  delete layout.parentInfo;


  // Attendance: counted from the first day of the term to the closing day
  // (or to today while the term is still running).
  // Present and late count as attended. Excused days are left out, the same rule
  // the Attendance page uses for its rate.
  const attendance = {};

  if (period.termBegins && studentIds.length > 0) {
    const to = period.schoolCloses || todayInLagos();

    const { rows } = await query(
      `select student_id as "studentId",
              count(*) filter (where status = 'present')::int as present,
              count(*) filter (where status = 'late')::int    as late,
              count(*) filter (where status = 'absent')::int   as absent,
              count(*) filter (where status = 'excused')::int as excused
         from attendance
        where student_id = any($1)
          and attendance_date between $2::date and $3::date
        group by student_id`,
      [studentIds, period.termBegins, to]
    );

    rows.forEach((row) => {
      const opened = row.present + row.late + row.absent + row.excused;
      const attended = row.present + row.late;

      attendance[row.studentId] = {
        opened,
        present: row.present,
        late: row.late,
        absent: row.absent,
        excused: row.excused,
        percent: opened > 0 ? Math.round((attended / opened) * 100) : null,
      };
    });
  }


  // An approved manual term summary overrides the daily calculation for that student.
  if (studentIds.length > 0) {
    const { rows: manualRows } = await query(
      `select r.student_id as "studentId", sh.total_school_days as opened,
              r.present, r.absent, r.late, r.excused
         from term_attendance_sheets sh
         join term_attendance_records r on r.sheet_id = sh.id
        where sh.academic_year = $1 and sh.term = $2
          and sh.status = 'approved' and r.student_id = any($3::uuid[])
          and sh.class_id = $4`,
      [year, term, studentIds, classId]
    );
    manualRows.forEach((row) => {
      attendance[row.studentId] = {
        opened: row.opened, present: row.present, absent: row.absent,
        late: row.late, excused: row.excused,
        percent: row.opened > 0 ? Math.round(((row.present + row.late) / row.opened) * 100) : null,
      };
    });
  }

  return { header, period, fee, signature, attendance, layout };
}
