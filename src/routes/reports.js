import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { getLevelGradingConfig, gradeForConfig } from '../utils/gradingConfig.js';
import { streamReportPdf } from '../utils/reportPdf.js';
import { adminOnly } from '../middleware/auth.js';
import { approvedOnly as approvedSql } from '../utils/approval.js';
import { createZip } from '../utils/zipWriter.js';
import { renderToBuffer, sendZip } from '../utils/pdfBuffer.js';
import { loadReportExtras } from '../utils/reportExtras.js';
import { recommend, sessionDates } from '../utils/promotionRule.js';

const router = Router();


const periodSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
});

const headTeacherSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
  headTeacherName: z.string().trim().max(100).default(''),
  headTeacherSignature: z.string().max(300000).optional(),
  comments: z.array(z.object({
    studentId: z.string().uuid(),
    comment: z.string().trim().max(500),
  })).max(2000).default([]),
});
const HEAD_TEACHER_SIGNATURE_PATTERN = /^data:image\\/png;base64,[A-Za-z0-9+/=]+$/;


/**
 * Students who belong on a class report for a session.
 * This includes students who have since been promoted or have graduated,
 * so old report cards keep working after promotion.
 *
 * A student is included when they:
 *   - have scores recorded in that class for that session, or
 *   - were moved out of that class (class history) in that session, or
 *   - are in that class right now and the session is the current one.
 */
function ageAt(dateOfBirth, referenceDate) {
  if (!dateOfBirth) return null;
  const dob = new Date(`${dateOfBirth}T12:00:00`);
  const ref = new Date(`${referenceDate}T12:00:00`);
  if (Number.isNaN(dob.getTime()) || Number.isNaN(ref.getTime()) || dob > ref) return null;
  let age = ref.getFullYear() - dob.getFullYear();
  const beforeBirthday = ref.getMonth() < dob.getMonth() ||
    (ref.getMonth() === dob.getMonth() && ref.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return age;
}

async function findClassStudents(classId, year, term = null) {
  const { rows } = await query(
    `select s.id,
            s.admission_no as "admissionNo",
            s.full_name as name,
            s.gender,
            s.dob::text as "dateOfBirth",
            s.guardian_name as "parentName",
            s.elective_subject_id as "electiveSubjectId"
       from students s
      where s.id in (select student_id from assessments
                      where class_id = $1 and academic_year = $2
                        and ($3::text is null or term = $3))
         or s.id in (select student_id from student_class_history
                      where class_id = $1 and academic_year = $2)
         or (s.class_id = $1 and s.status = 'Active'
             and $2 = (select academic_year from settings))
      order by s.full_name`,
    [classId, year, term]
  );

  return rows;
}


/**
 * Build the full report for one class.
 *
 * Rules:
 *  - The average uses only subjects that have a recorded score.
 *    A missing score is never counted as zero.
 *  - Only students with every required subject result are ranked.
 *  - Positions use dense ranking: tied students share a position and the
 *    next distinct result receives the next consecutive position (1, 1, 2).
 */
async function buildClassReport(classId, year, term, { onlyApproved = false, withExtras = false } = {}) {
  const classRow = await queryOne(
    `select c.id, c.name, c.level, u.name as "classTeacherName"
       from classes c left join users u on u.id = c.class_teacher_id
      where c.id = $1`,
    [classId]
  );

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  const students = await findClassStudents(classId, year, term);
  const studentIds = students.map((student) => student.id);
  const { rows: enrollmentRows } = studentIds.length ? await query(
    `select s.id as "studentId", cs.subject_id as "subjectId", sub.name as subject
       from students s
       join class_subjects cs on cs.class_id = $1
       join subjects sub on sub.id = cs.subject_id
      where s.id = any($2::uuid[])
        and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id)
      union
     select s.id as "studentId", a.subject_id as "subjectId", sub.name as subject
       from students s join assessments a on a.student_id = s.id
       join subjects sub on sub.id = a.subject_id
      where s.id = any($2::uuid[]) and a.class_id = $1 and a.academic_year = $3
        and ($4::text is null or a.term = $4)
        and (s.class_id <> $1 or exists (select 1 from class_subjects cs where cs.class_id = $1 and cs.subject_id = a.subject_id and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id)))`,
    [classId, studentIds, year, term]
  ) : { rows: [] };
  const enrolledByStudent = new Map();
  for (const row of enrollmentRows) {
    if (!enrolledByStudent.has(row.studentId)) enrolledByStudent.set(row.studentId, new Map());
    enrolledByStudent.get(row.studentId).set(row.subjectId, row.subject);
  }

  const { rows: scores } = await query(
    `select a.student_id as "studentId",
            a.subject_id as "subjectId",
            sub.name     as subject,
            a.ca1, a.ca2, a.ca3, a.exam, a.total,
            sh.grading_config as "gradingConfig"
       from assessments a
       join subjects sub on sub.id = a.subject_id
       left join assessment_sheets sh
              on sh.class_id = a.class_id and sh.subject_id = a.subject_id
             and sh.academic_year = a.academic_year and sh.term = a.term
      where a.student_id = any($1)
        and a.academic_year = $2
        and a.term = $3
        and a.class_id = $5
        and ${approvedSql('a', '$4')}
      order by sub.name`,
    [students.map((student) => student.id), year, term, onlyApproved, classId]
  );

  const fallbackGradingConfig = await getLevelGradingConfig(classRow.level);

  // Subjects whose scores exist but are not approved yet (left out of printed report cards).
  let pendingSubjects = [];

  if (onlyApproved) {
    const { rows } = await query(
      `select distinct sub.name
         from assessments a
         join subjects sub on sub.id = a.subject_id
        where a.student_id = any($1)
          and a.academic_year = $2
          and a.term = $3
          and a.class_id = $5
          and not ${approvedSql('a', '$4')}
        order by sub.name`,
      [students.map((student) => student.id), year, term, true, classId]
    );

    pendingSubjects = rows.map((row) => row.name);
  }

  const dates = await queryOne('select next_term_begins::text as "nextTermBegins" from settings');

  // Union of subjects enrolled by at least one student in this class.
  const subjectMap = new Map();
  for (const enrolled of enrolledByStudent.values()) for (const [id, name] of enrolled) subjectMap.set(id, name);
  const expectedSubjects = [...subjectMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

  const headTeacher = await queryOne(
    `select head_teacher_name as "name", signature
       from report_head_teacher_signatures
      where class_id = $1 and academic_year = $2 and term = $3`,
    [classId, year, term]
  );
  const { rows: headTeacherCommentRows } = studentIds.length ? await query(
    `select student_id as "studentId", comment
       from report_head_teacher_comments
      where class_id = $1 and academic_year = $2 and term = $3
        and student_id = any($4::uuid[])`,
    [classId, year, term, studentIds]
  ) : { rows: [] };
  const headTeacherCommentsByStudent = new Map(
    headTeacherCommentRows.map((item) => [item.studentId, item.comment])
  );

  const rows = students.map((student) => {
    const enrolled = enrolledByStudent.get(student.id) || new Map();
    const records = scores
      .filter((score) => score.studentId === student.id && enrolled.has(score.subjectId))
      .map((score) => ({
        ...score,
        ...gradeForConfig(score.total, score.gradingConfig || fallbackGradingConfig),
      }));

    const recordedTotal = records.reduce((sum, record) => sum + record.total, 0);
    const missing = [...enrolled.entries()]
      .filter(([subjectId]) => !records.some((record) => record.subjectId === subjectId))
      .map(([, subjectName]) => subjectName);
    const complete = enrolled.size > 0 && missing.length === 0 && records.length === enrolled.size;
    const total = complete ? recordedTotal : null;
    const average = complete ? recordedTotal / enrolled.size : null;

    return {
      student,
      records,
      subjectsCount: enrolled.size,
      total,
      average: average == null ? null : Math.round(average * 100) / 100,
      ...(average == null ? {} : gradeForConfig(average, records[0]?.gradingConfig || fallbackGradingConfig)),
      missing,
      // Comments remain blank until an authorised staff member enters an actual comment.
      teacherComment: '',
      classTeacherName: classRow.classTeacherName || '',
      headTeacherComment: headTeacherCommentsByStudent.get(student.id) || '',
      headTeacherName: headTeacher?.name || '',
      headTeacherSignature: headTeacher?.signature || '',
      principalComment: '',
    };
  });

  // Dense ranking: only complete result sets are eligible.
  const ranked = rows.filter((row) =>
    row.subjectsCount > 0 &&
    row.missing.length === 0 &&
    row.records.length === row.subjectsCount &&
    row.average != null
  );
  const distinctHigherAverages = (average) =>
    [...new Set(ranked.filter((other) => other.average > average).map((other) => other.average))].length;

  rows.forEach((row) => {
    const complete = row.subjectsCount > 0 && row.missing.length === 0 && row.records.length === row.subjectsCount;
    row.position = complete && ranked.length > 1 ? 1 + distinctHigherAverages(row.average) : null;
    row.of = ranked.length;
    row.rankingStatus = complete ? (ranked.length > 1 ? 'Ranked' : 'Not enough students') : 'Pending';
  });

  // Header settings, dates, fees, signature and attendance are only needed for printed cards.
  let extras = null;

  if (withExtras) {
    extras = await loadReportExtras({
      level: classRow.level,
      year,
      term,
      studentIds: students.map((student) => student.id),
    });

    const ageReference = extras.period.schoolCloses || new Date().toISOString().slice(0, 10);
    rows.forEach((row) => {
      row.attendance = extras.attendance[row.student.id] || null;
      row.student.age = ageAt(row.student.dateOfBirth, ageReference);
    });

    // Promotion is a session-level recommendation, so it is only finalised on Third Term cards.
    const promotionRules = await queryOne(
      `select require_approval as "requireApproval",
              promotion_pass_mark as "passMark",
              promotion_min_attendance as "minAttendance"
         from settings`
    );
    const session = sessionDates(year);
    const studentIds = students.map((student) => student.id);
    const { rows: sessionAverages } = studentIds.length ? await query(
      `select a.student_id as "studentId",
              round(avg(a.total)::numeric, 1)::float as average
         from assessments a
        where a.student_id = any($1)
          and a.academic_year = $2
          and ${approvedSql('a', '$3')}
        group by a.student_id`,
      [studentIds, year, Boolean(promotionRules?.requireApproval)]
    ) : { rows: [] };
    const { rows: sessionAttendance } = session && studentIds.length ? await query(
      `select student_id as "studentId",
              count(*) filter (where status in ('present', 'late'))::int as attended,
              count(*) filter (where status in ('present', 'late', 'absent'))::int as counted
         from attendance
        where student_id = any($1)
          and attendance_date between $2::date and $3::date
        group by student_id`,
      [studentIds, session.from, session.to]
    ) : { rows: [] };
    const { rows: decisions } = studentIds.length ? await query(
      `select distinct on (student_id) student_id as "studentId", action,
              to_class_id as "toClassId"
         from student_class_history
        where student_id = any($1) and academic_year = $2
        order by student_id, created_at desc`,
      [studentIds, year]
    ) : { rows: [] };
    const averageByStudent = new Map(sessionAverages.map((item) => [item.studentId, item.average]));
    const attendanceByStudent = new Map(sessionAttendance.map((item) => [
      item.studentId,
      item.counted > 0 ? Math.round((item.attended / item.counted) * 100) : null,
    ]));
    const decisionByStudent = new Map(decisions.map((item) => [item.studentId, item.action]));

    rows.forEach((row) => {
      if (term !== 'Third Term') {
        row.promotionRecommendation = 'Available after Third Term';
        row.promotionDecision = 'Not final';
        return;
      }
      const recommendation = recommend({
        average: averageByStudent.get(row.student.id) ?? null,
        attendanceRate: attendanceByStudent.get(row.student.id) ?? null,
        passMark: promotionRules?.passMark ?? 40,
        minAttendance: promotionRules?.minAttendance ?? 0,
      });
      row.promotionRecommendation = recommendation.recommendation;
      row.promotionReasons = recommendation.reasons;
      const decision = decisionByStudent.get(row.student.id);
      row.promotionDecision = decision === 'Promoted' ? 'Promoted'
        : decision === 'Repeated' ? 'Repeated'
        : decision === 'Graduated' ? 'Graduated'
        : 'Pending admin confirmation';
    });
  }

  const reportGradingConfig = scores.find((score) => score.gradingConfig)?.gradingConfig || fallbackGradingConfig;

  return {
    class: classRow,
    gradingConfig: reportGradingConfig,
    year,
    term,
    extras,
    nextTermBegins: dates?.nextTermBegins || null,
    pendingSubjects,
    expectedSubjects,
    incomplete: rows.filter((row) => row.missing.length > 0).length,
    students: rows,
  };
}


async function loadSchool(withLogo = false) {
  return queryOne(
    `select school_name as "schoolName",
            short_name  as "shortName",
            address,
            principal,
            ${withLogo ? 'logo' : "'' as logo"}
       from settings`
  );
}


// Printed report cards show only approved results when the school requires approval.
async function approvalRequired() {
  const row = await queryOne('select require_approval as "required" from settings');

  return Boolean(row?.required);
}


// Stop with a clear message when nothing in the class has been approved yet.
function assertSomethingApproved(report, onlyApproved) {
  if (onlyApproved && report.expectedSubjects.length === 0 && report.pendingSubjects.length > 0) {
    throw httpError(
      409,
      `None of the results for ${report.class.name} are approved yet (${report.pendingSubjects.join(', ')}). Approve them in Results review first.`
    );
  }
}


// ---------------------------------------------------------------
// Student list for a class and session (includes students who moved up)
// ---------------------------------------------------------------
router.get('/class/:classId/students', async (req, res) => {
  const { year } = z.object({ year: z.string().min(4) }).parse(req.query);

  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  res.json({ data: await findClassStudents(req.params.classId, year) });
});


// ---------------------------------------------------------------
// Head Teacher comments and class/session signature.
// Only administrators can maintain these official report-card details.
// ---------------------------------------------------------------
router.get('/class/:classId/head-teacher', adminOnly, async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);
  const classRow = await queryOne('select id, name from classes where id = $1', [req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const students = await findClassStudents(req.params.classId, year, term);
  const studentIds = students.map((student) => student.id);
  const headTeacher = await queryOne(
    `select head_teacher_name as "name", signature
       from report_head_teacher_signatures
      where class_id = $1 and academic_year = $2 and term = $3`,
    [req.params.classId, year, term]
  );
  const { rows: comments } = studentIds.length ? await query(
    `select student_id as "studentId", comment
       from report_head_teacher_comments
      where class_id = $1 and academic_year = $2 and term = $3
        and student_id = any($4::uuid[])`,
    [req.params.classId, year, term, studentIds]
  ) : { rows: [] };

  res.json({
    class: classRow,
    headTeacher: headTeacher || { name: '', signature: '' },
    comments,
  });
});


router.put('/class/:classId/head-teacher', adminOnly, async (req, res) => {
  const input = headTeacherSchema.parse(req.body);
  const classRow = await queryOne('select id, name from classes where id = $1', [req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const changeSignature = input.headTeacherSignature !== undefined;
  const newSignature = input.headTeacherSignature || '';
  if (changeSignature && newSignature && !HEAD_TEACHER_SIGNATURE_PATTERN.test(newSignature)) {
    throw httpError(400, 'The Head Teacher signature must be a PNG image.');
  }

  const students = await findClassStudents(req.params.classId, input.year, input.term);
  const allowedStudentIds = new Set(students.map((student) => student.id));
  const invalidStudent = input.comments.find((item) => !allowedStudentIds.has(item.studentId));
  if (invalidStudent) {
    throw httpError(400, 'One or more selected students do not belong to this class for the chosen academic period.');
  }

  await transaction(async (client) => {
    await client.query(
      `insert into report_head_teacher_signatures
         (class_id, academic_year, term, head_teacher_name, signature, updated_by)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (class_id, academic_year, term) do update
          set head_teacher_name = excluded.head_teacher_name,
              signature = case when $7::boolean then excluded.signature
                               else report_head_teacher_signatures.signature end,
              updated_by = excluded.updated_by,
              updated_at = now()`,
      [
        req.params.classId,
        input.year,
        input.term,
        input.headTeacherName,
        newSignature,
        req.user.id,
        changeSignature,
      ]
    );

    for (const item of input.comments) {
      if (!item.comment) {
        await client.query(
          `delete from report_head_teacher_comments
            where student_id = $1 and class_id = $2
              and academic_year = $3 and term = $4`,
          [item.studentId, req.params.classId, input.year, input.term]
        );
        continue;
      }

      await client.query(
        `insert into report_head_teacher_comments
           (student_id, class_id, academic_year, term, comment, updated_by)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (student_id, class_id, academic_year, term) do update
            set comment = excluded.comment,
                updated_by = excluded.updated_by,
                updated_at = now()`,
        [item.studentId, req.params.classId, input.year, input.term, item.comment, req.user.id]
      );
    }

    await logActivity(
      req.user,
      'Head Teacher report details updated',
      `${classRow.name}, ${input.term} ${input.year}: ${input.comments.length} student comment(s)`,
      client
    );
  });

  const headTeacher = await queryOne(
    `select head_teacher_name as "name", signature
       from report_head_teacher_signatures
      where class_id = $1 and academic_year = $2 and term = $3`,
    [req.params.classId, input.year, input.term]
  );
  const { rows: comments } = await query(
    `select student_id as "studentId", comment
       from report_head_teacher_comments
      where class_id = $1 and academic_year = $2 and term = $3`,
    [req.params.classId, input.year, input.term]
  );

  res.json({ headTeacher: headTeacher || { name: '', signature: '' }, comments });
});


// ---------------------------------------------------------------
// JSON reports (used by the "Check missing scores" screen)
// ---------------------------------------------------------------
router.get('/class/:classId', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const report = await buildClassReport(req.params.classId, year, term);

  await logActivity(req.user, 'Report generated', `${report.class.name} (class), ${term} ${year}`);

  res.json({ school: await loadSchool(), ...report });
});


router.get('/student/:id', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  const student = await queryOne('select class_id from students where id = $1', [req.params.id]);

  if (!student) {
    throw httpError(404, 'Student not found.');
  }

  // For an old session the student may have been in a different class.
  const classId = req.query.classId || student.class_id;

  if (!(await canViewClass(req.user, classId))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  const report = await buildClassReport(classId, year, term);
  const card = report.students.find((row) => row.student.id === req.params.id);

  if (!card) {
    throw httpError(404, 'This student has no report for that class and period.');
  }

  await logActivity(req.user, 'Report generated', `${card.student.name}, ${term} ${year}`);

  res.json({
    school: await loadSchool(),
    class: report.class,
    year,
    term,
    expectedSubjects: report.expectedSubjects,
    ...card,
  });
});


// ---------------------------------------------------------------
// PDF reports (used for preview, print and download)
// ---------------------------------------------------------------

// Every student in the class, one per page.
router.get('/class/:classId/pdf', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const onlyApproved = await approvalRequired();
  const report = await buildClassReport(req.params.classId, year, term, { onlyApproved, withExtras: true });

  if (report.students.length === 0) {
    throw httpError(404, 'This class has no students for that session.');
  }

  assertSomethingApproved(report, onlyApproved);

  await logActivity(req.user, 'Report generated', `${report.class.name} (class PDF), ${term} ${year}`);

  streamReportPdf(res, {
    school: await loadSchool(true),
    report,
    cards: report.students,
    fileName: `${report.class.name} ${term} ${year}`,
  });
});


// One student.
router.get('/student/:id/pdf', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  const student = await queryOne('select class_id from students where id = $1', [req.params.id]);

  if (!student) {
    throw httpError(404, 'Student not found.');
  }

  const classId = req.query.classId || student.class_id;

  if (!(await canViewClass(req.user, classId))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  const onlyApproved = await approvalRequired();
  const report = await buildClassReport(classId, year, term, { onlyApproved, withExtras: true });
  const card = report.students.find((row) => row.student.id === req.params.id);

  if (!card) {
    throw httpError(404, 'This student has no report for that class and period.');
  }

  assertSomethingApproved(report, onlyApproved);

  await logActivity(req.user, 'Report generated', `${card.student.name} (PDF), ${term} ${year}`);

  streamReportPdf(res, {
    school: await loadSchool(true),
    report,
    cards: [card],
    fileName: `${card.student.name} ${term} ${year}`,
  });
});


// ---------------------------------------------------------------
// ZIP downloads: one PDF per student
// ---------------------------------------------------------------
const fileSafe = (text) => String(text).replace(/[\\/]+/g, '-');

async function cardEntries(school, report, folder = '') {
  const entries = [];

  for (const card of report.students) {
    const data = await renderToBuffer((out) =>
      streamReportPdf(out, { school, report, cards: [card], fileName: card.student.name })
    );

    entries.push({
      name: `${folder}${fileSafe(card.student.name)} - ${fileSafe(card.student.admissionNo)}.pdf`,
      data,
    });
  }

  return entries;
}


// Every student of one class.
router.get('/class/:classId/zip', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  if (!(await canViewClass(req.user, req.params.classId))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const onlyApproved = await approvalRequired();
  const report = await buildClassReport(req.params.classId, year, term, { onlyApproved, withExtras: true });

  if (report.students.length === 0) {
    throw httpError(404, 'This class has no students for that session.');
  }

  assertSomethingApproved(report, onlyApproved);

  const entries = await cardEntries(await loadSchool(true), report);

  await logActivity(req.user, 'Report cards zipped', `${report.class.name}, ${term} ${year}: ${entries.length} file(s)`);

  sendZip(res, createZip(entries), `${report.class.name} ${term} ${fileSafe(year)}`);
});


// Every class of the school, one folder per class (admin only).
router.get('/school/zip', adminOnly, async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  const { rows: classes } = await query(
    `select id, name
       from classes
      where status = 'active'
      order by array_position(array['Nursery', 'Primary', 'JSS', 'SSS'], level), name`
  );

  const onlyApproved = await approvalRequired();
  const school = await loadSchool(true);
  const entries = [];
  const skipped = [];

  for (const classRow of classes) {
    const report = await buildClassReport(classRow.id, year, term, { onlyApproved, withExtras: true });

    if (report.students.length === 0) {
      continue;
    }

    if (onlyApproved && report.expectedSubjects.length === 0) {
      skipped.push(`${classRow.name}: ${report.pendingSubjects.length > 0 ? 'results not approved yet' : 'no results'}`);
      continue;
    }

    entries.push(...await cardEntries(school, report, `${fileSafe(classRow.name)}/`));
  }

  if (entries.length === 0) {
    throw httpError(404, 'There are no report cards to download yet. Check that results are approved.');
  }

  if (skipped.length > 0) {
    entries.push({ name: '_Not included.txt', data: Buffer.from(`These classes were left out:\n${skipped.join('\n')}\n`) });
  }

  await logActivity(req.user, 'Report cards zipped', `All classes, ${term} ${year}: ${entries.length} file(s)`);

  sendZip(res, createZip(entries), `Report cards ${term} ${fileSafe(year)}`);
});


export default router;
