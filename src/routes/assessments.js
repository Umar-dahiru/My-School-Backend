import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canTeach } from '../utils/access.js';
import { gradeFor } from '../utils/grading.js';
import { getLevelGradingConfig, gradeForConfig, validateScoreRecord } from '../utils/gradingConfig.js';
import { saveOfficialScores } from '../utils/resultsStore.js';
import { SCORE_FIELDS, isOpenForEntry } from '../utils/sheetRules.js';
import { SqlFilter, getPagination } from '../utils/filters.js';

const router = Router();
router.use(requireRole('admin', 'teacher'));


// ---------------------------------------------------------------
// Validation: CA scores 0-10, exam 0-70, whole numbers only.
// The total is calculated by the database, never sent by the client.
// ---------------------------------------------------------------
const termSchema = z.enum(['First Term', 'Second Term', 'Third Term']);

function scoreSchema() {
  return z
    .number({ invalid_type_error: 'Must be a number' })
    .int('Whole numbers only')
    .min(0)
    .max(100, 'Maximum is 100');
}

const bulkSchema = z.object({
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  year: z.string().min(4),
  term: termSchema,
  records: z
    .array(
      z.object({
        studentId: z.string().uuid(),
        ca1: scoreSchema(),
        ca2: scoreSchema(),
        ca3: scoreSchema(),
        exam: scoreSchema(),
      })
    )
    .min(1)
    .max(500),
});

const sheetSchema = z.object({
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  year: z.string(),
  term: termSchema,
});


function withGrade(row, config = null) {
  if (row.total == null) return { ...row, grade: '-', remark: '-' };
  return { ...row, ...(config ? gradeForConfig(row.total, config) : gradeFor(row.total)) };
}


// Teachers may only see scores for class + subject pairs assigned to them.
function limitToTeacher(filter, user) {
  if (user.role !== 'teacher') {
    return;
  }

  filter.add(
    `exists (
       select 1 from teacher_assignments ta
        where ta.school_id = ?
          and ta.teacher_id = ?
          and ta.class_id = a.class_id
          and ta.subject_id = a.subject_id
          and ta.status = 'active'
     )`,
    user.schoolId,
    user.id
  );
}


// ---------------------------------------------------------------
// Browse saved assessments
// ---------------------------------------------------------------
router.get('/', async (req, res) => {
  const { page, limit, offset } = getPagination(req);
  const { year, term, classId, subjectId, teacherId } = req.query;
  const filter = new SqlFilter();
  filter.add('a.school_id = ?', req.user.schoolId);

  limitToTeacher(filter, req.user);

  if (year) filter.add('a.academic_year = ?', year);
  if (term) filter.add('a.term = ?', term);
  if (classId) filter.add('a.class_id = ?', classId);
  if (subjectId) filter.add('a.subject_id = ?', subjectId);
  if (teacherId && req.user.role === 'admin') filter.add('a.teacher_id = ?', teacherId);

  const fromClause = `
    from assessments a
    join students s   on s.id = a.student_id and s.school_id = a.school_id
    join classes c    on c.id = a.class_id and c.school_id = a.school_id
    join subjects sub on sub.id = a.subject_id and sub.school_id = a.school_id
    left join users t on t.id = a.teacher_id
    left join assessment_sheets sh
           on sh.school_id = a.school_id
          and sh.class_id = a.class_id and sh.subject_id = a.subject_id
          and sh.academic_year = a.academic_year and sh.term = a.term
    ${filter.where}
  `;

  const count = await queryOne(`select count(*)::int as total ${fromClause}`, filter.params);

  const { rows } = await query(
    `select a.id,
            a.student_id                       as "studentId",
            s.full_name as "studentName",
            s.admission_no                     as "admissionNo",
            c.name                             as "className",
            sub.name                           as "subjectName",
            t.name                             as "teacherName",
            a.academic_year                    as "year",
            a.term,
            a.ca1, a.ca2, a.ca3, a.exam, a.total,
            a.updated_at                       as "updatedAt",
            sh.status                          as "sheetStatus",
            sh.grading_config                  as "gradingConfig"
       ${fromClause}
      order by a.updated_at desc
      limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows.map((row) => withGrade(row, row.gradingConfig)), total: count.total, page, limit });
});


// ---------------------------------------------------------------
// Score sheet: every active student in the class, with any saved scores
// ---------------------------------------------------------------
router.get('/sheet', async (req, res) => {
  const { classId, subjectId, year, term } = sheetSchema.parse(req.query);

  if (!(await canTeach(req.user, classId, subjectId))) {
    throw httpError(403, 'You can only open sheets for your assigned classes and subjects.');
  }

  const sheet = await queryOne(
    `select id, status, review_note as "reviewNote", grading_config as "gradingConfig",
            submitted_at as "submittedAt", reviewed_at as "reviewedAt"
       from assessment_sheets
      where school_id = $1 and class_id = $2 and subject_id = $3
        and academic_year = $4 and term = $5`,
    [req.user.schoolId, classId, subjectId, year, term]
  );

  const classRow = await queryOne(
    'select level from classes where school_id = $1 and id = $2',
    [req.user.schoolId, classId]
  );
  const gradingConfig = sheet?.gradingConfig || await getLevelGradingConfig(classRow?.level);

  // A draft (when there is one) replaces the saved scores on screen.
  const { rows } = await query(
    `select s.id as "studentId",
            s.full_name as name,
            s.admission_no as "admissionNo",
            case when d.student_id is not null then d.ca1  else a.ca1  end as ca1,
            case when d.student_id is not null then d.ca2  else a.ca2  end as ca2,
            case when d.student_id is not null then d.ca3  else a.ca3  end as ca3,
            case when d.student_id is not null then d.exam else a.exam end as exam,
            (d.student_id is not null) as "isDraft"
       from students s
       left join assessments a
              on a.student_id = s.id
             and a.school_id = s.school_id
             and a.subject_id = $3
             and a.academic_year = $4
             and a.term = $5
       left join assessment_drafts d
              on d.school_id = s.school_id
             and d.student_id = s.id
             and d.sheet_id = $6
      where s.school_id = $1
        and s.class_id = $2
        and s.status = 'Active'
        and exists (select 1 from class_subjects cs where cs.school_id = s.school_id and cs.class_id = $2 and cs.subject_id = $3 and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id))
      order by s.full_name`,
    [req.user.schoolId, classId, subjectId, year, term, sheet?.id || null]
  );

  const data = rows.map((row) => {
    const complete = SCORE_FIELDS.every((field) => Number.isInteger(row[field]));

    return complete
      ? withGrade({ ...row, total: SCORE_FIELDS.reduce((sum, field) => sum + row[field], 0) }, gradingConfig)
      : { ...row, total: null };
  });

  const status = sheet?.status || 'not_started';

  res.json({
    data,
    sheet: {
      status,
      reviewNote: sheet?.reviewNote || '',
      submittedAt: sheet?.submittedAt || null,
      reviewedAt: sheet?.reviewedAt || null,
      canEdit: isOpenForEntry(status),
      gradingConfig,
    },
  });
});


// ---------------------------------------------------------------
// Save scores for a whole class at once.
// Saving the same student/subject/term/year again updates the old record,
// so duplicates are impossible.
// ---------------------------------------------------------------
router.put('/bulk', async (req, res) => {
  const input = bulkSchema.parse(req.body);

  if (!(await canTeach(req.user, input.classId, input.subjectId))) {
    throw httpError(403, 'You can only record scores for your assigned classes and subjects.');
  }

  const studentIds = input.records.map((record) => record.studentId);

  if (new Set(studentIds).size !== studentIds.length) {
    throw httpError(400, 'A student appears more than once.');
  }

  const savedSheet = await queryOne(
    `select grading_config as "gradingConfig" from assessment_sheets
      where school_id = $1 and class_id = $2 and subject_id = $3
        and academic_year = $4 and term = $5`,
    [req.user.schoolId, input.classId, input.subjectId, input.year, input.term]
  );
  const classLevel = await queryOne(
    'select level from classes where school_id = $1 and id = $2',
    [req.user.schoolId, input.classId]
  );
  const gradingConfig = savedSheet?.gradingConfig || await getLevelGradingConfig(classLevel?.level);
  const scoreErrors = input.records.flatMap((record) => validateScoreRecord(record, gradingConfig));
  if (scoreErrors.length) throw httpError(400, [...new Set(scoreErrors)].join(' '));

  const inClass = await queryOne(
    `select count(*)::int as total from students s
      where s.school_id = $1 and s.class_id = $2 and s.id = any($3)
        and exists (select 1 from class_subjects cs where cs.school_id = s.school_id and cs.class_id = $2 and cs.subject_id = $4 and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id))`,
    [req.user.schoolId, input.classId, studentIds, input.subjectId]
  );

  if (inClass.total !== studentIds.length) {
    throw httpError(400, 'Some students do not belong to the selected class.');
  }

  const subject = await queryOne('select name from subjects where school_id = $1 and id = $2', [req.user.schoolId, input.subjectId]);
  const classRow = await queryOne('select name from classes where school_id = $1 and id = $2', [req.user.schoolId, input.classId]);

  if (!subject || !classRow) {
    throw httpError(404, 'Class or subject not found.');
  }

  // Record who is responsible for the scores.
  let teacherId = req.user.id;

  if (req.user.role === 'admin') {
    const assigned = await queryOne(
      `select teacher_id from teacher_assignments
        where school_id = $1 and class_id = $2 and subject_id = $3 and status = 'active'
        limit 1`,
      [req.user.schoolId, input.classId, input.subjectId]
    );

    teacherId = assigned?.teacher_id || req.user.id;
  }

  const result = await transaction(async (client) => {
    // Submitted and approved sheets are locked. (The score page now uses Save draft / Submit;
    // this older route stays for compatibility and follows the same locks.)
    const { rows: [sheet] } = await client.query(
      `insert into assessment_sheets (school_id, class_id, subject_id, academic_year, term, status, grading_config)
       values ($1, $2, $3, $4, $5, 'draft', $6::jsonb)
       on conflict (school_id, class_id, subject_id, academic_year, term)
       do update set grading_config = coalesce(assessment_sheets.grading_config, excluded.grading_config),
                     updated_at = now()
       returning status, grading_config as "gradingConfig"`,
      [req.user.schoolId, input.classId, input.subjectId, input.year, input.term, JSON.stringify(gradingConfig)]
    );

    if (!isOpenForEntry(sheet.status)) {
      throw httpError(409, 'These scores are submitted or approved and locked. Ask an administrator to return the sheet or record a correction.');
    }

    const { created, updated } = await saveOfficialScores(client, {
      ...input,
      teacherId,
      user: req.user,
      reason: 'Changed through the older save route',
    });

    const action = updated > 0 && created === 0 ? 'Assessment updated' : 'Assessment submitted';

    await logActivity(
      req.user,
      action,
      `${classRow.name}, ${subject.name}, ${input.term} ${input.year}: ${created} new, ${updated} updated`,
      client
    );

    return { created, updated };
  });

  res.json(result);
});


export default router;
