import { query, queryOne, currentTenantId } from '../db.js';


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
export async function loadReportExtras({ level, year, term, studentIds }) {
  const schoolId = currentTenantId();
  if (!schoolId) throw new Error('School context is required to load report extras.');
  const levelKey = canonicalLevel(level);

  const header = (await queryOne(
    `select report_title as title, motto, phone, email, show_logo as "showLogo"
       from report_header where school_id = $1`, [schoolId]
  )) || DEFAULT_HEADER;

  const saved = await queryOne(
    `select term_begins::text      as "termBegins",
            school_closes::text    as "schoolCloses",
            next_term_begins::text as "nextTermBegins",
            notice
       from report_periods
      where school_id = $1 and academic_year = $2 and term = $3`,
    [schoolId, year, term]
  );

  // The resumption date saved in Settings still applies to the current term.
  const settings = await queryOne(
    `select academic_year as year, current_term as term, next_term_begins::text as "nextTermBegins"
       from settings where school_id = $1`, [schoolId]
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
      where school_id = $1 and academic_year = $2 and term = $3 and level = $4`,
    [schoolId, year, term, levelKey]
  )) || { amount: null, note: '' };

  const signatureRow = await queryOne(
    `select principal_name as name, signature as image
       from report_level_signatures where school_id = $1 and level = $2`,
    [schoolId, levelKey]
  );

  const principalFallback = (await queryOne('select principal from settings where school_id = $1', [schoolId]))?.principal || 'The Principal';

  const signature = {
    name: signatureRow?.name || principalFallback,
    image: signatureRow?.image || '',
  };

  const layoutRow = await queryOne(
    'select sections from report_level_layouts where school_id = $1 and level = $2',
    [schoolId, levelKey]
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
              count(*) filter (where status = 'absent')::int   as absent
         from attendance
        where school_id = $1
          and student_id = any($2::uuid[])
          and attendance_date between $3::date and $4::date
        group by student_id`,
      [schoolId, studentIds, period.termBegins, to]
    );

    rows.forEach((row) => {
      const opened = row.present + row.late + row.absent;
      const attended = row.present + row.late;

      attendance[row.studentId] = {
        opened,
        present: row.present,
        late: row.late,
        absent: row.absent,
        percent: opened > 0 ? Math.round((attended / opened) * 100) : null,
      };
    });
  }

  return { header, period, fee, signature, attendance, layout };
}
