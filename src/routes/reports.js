import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { gradeFor, commentFor } from '../utils/grading.js';
import { streamReportPdf } from '../utils/reportPdf.js';

const router = Router();


const periodSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
});


/**
 * Build the full report for one class.
 *
 * Rules:
 *  - The average uses only subjects that have a recorded score.
 *    A missing score is never counted as zero.
 *  - Positions use standard competition ranking: tied students share a
 *    position and the next position is skipped (1, 2, 2, 4).
 *  - A position is only shown when at least two students have scores.
 */
async function buildClassReport(classId, year, term) {
  const classRow = await queryOne('select id, name, level from classes where id = $1', [classId]);

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  const { rows: students } = await query(
    `select id,
            admission_no as "admissionNo",
            concat_ws(' ', first_name, middle_name, last_name) as name,
            gender
       from students
      where class_id = $1 and status = 'Active'
      order by last_name, first_name`,
    [classId]
  );

  const { rows: scores } = await query(
    `select a.student_id as "studentId",
            a.subject_id as "subjectId",
            sub.name     as subject,
            a.ca1, a.ca2, a.ca3, a.exam, a.total
       from assessments a
       join subjects sub on sub.id = a.subject_id
      where a.student_id = any($1)
        and a.academic_year = $2
        and a.term = $3
      order by sub.name`,
    [students.map((student) => student.id), year, term]
  );

  // Every subject that has at least one score in this class.
  const subjectMap = new Map(scores.map((score) => [score.subjectId, score.subject]));

  const expectedSubjects = [...subjectMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const rows = students.map((student) => {
    const records = scores
      .filter((score) => score.studentId === student.id)
      .map((score) => ({ ...score, ...gradeFor(score.total) }));

    const total = records.reduce((sum, record) => sum + record.total, 0);
    const average = records.length > 0 ? total / records.length : null;

    const missing = expectedSubjects
      .filter((subject) => !records.some((record) => record.subjectId === subject.id))
      .map((subject) => subject.name);

    return {
      student,
      records,
      subjectsCount: records.length,
      total,
      average: average == null ? null : Math.round(average * 100) / 100,
      ...(average == null ? {} : gradeFor(average)),
      missing,
      teacherComment: commentFor(average),
      principalComment: commentFor(average),
    };
  });

  // Positions
  const ranked = rows.filter((row) => row.average != null);

  rows.forEach((row) => {
    const canRank = row.average != null && ranked.length > 1;

    row.position = canRank
      ? 1 + ranked.filter((other) => other.average > row.average).length
      : null;

    row.of = ranked.length;
  });

  return {
    class: classRow,
    year,
    term,
    expectedSubjects,
    incomplete: rows.filter((row) => row.missing.length > 0).length,
    students: rows,
  };
}


async function loadSchool() {
  return queryOne(
    'select school_name as "schoolName", address, principal from settings'
  );
}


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

  if (!(await canViewClass(req.user, student.class_id))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  const report = await buildClassReport(student.class_id, year, term);
  const card = report.students.find((row) => row.student.id === req.params.id);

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

  const report = await buildClassReport(req.params.classId, year, term);

  if (report.students.length === 0) {
    throw httpError(404, 'This class has no active students.');
  }

  await logActivity(req.user, 'Report generated', `${report.class.name} (class PDF), ${term} ${year}`);

  streamReportPdf(res, {
    school: await loadSchool(),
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

  if (!(await canViewClass(req.user, student.class_id))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  const report = await buildClassReport(student.class_id, year, term);
  const card = report.students.find((row) => row.student.id === req.params.id);

  if (!card) {
    throw httpError(404, 'Only active students have report cards.');
  }

  await logActivity(req.user, 'Report generated', `${card.student.name} (PDF), ${term} ${year}`);

  streamReportPdf(res, {
    school: await loadSchool(),
    report,
    cards: [card],
    fileName: `${card.student.name} ${term} ${year}`,
  });
});


export default router;
