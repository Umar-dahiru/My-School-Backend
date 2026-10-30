import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canTeach } from '../utils/access.js';
import { gradeFor } from '../utils/grading.js';
import { DEFAULT_GRADING_CONFIG, LEGACY_GRADING_CONFIG, loadGradingConfigForClass, validateLevelConfig } from '../utils/gradingConfig.js';
import { saveOfficialScores } from '../utils/resultsStore.js';
import { SCORE_FIELDS, isOpenForEntry } from '../utils/sheetRules.js';
import { SqlFilter, getPagination } from '../utils/filters.js';

const router = Router();


// ---------------------------------------------------------------
// Validation: CA scores 0-10, exam 0-70, whole numbers only.
// The total is calculated by the database, never sent by the client.
// ---------------------------------------------------------------
const termSchema = z.enum(['First Term', 'Second Term', 'Third Term']);

function scoreSchema(max) {
  return z
    .number({ invalid_type_error: 'Must be a number' })
    .int('Whole numbers only')
    .min(0)
    .max(max, `Maximum is ${max}`);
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
        ca1: scoreSchema(100),
        ca2: scoreSchema(100),
        ca3: scoreSchema(100),
        exam: scoreSchema(100),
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


function withGrade(row) {
  return { ...row, ...gradeFor(row.total, row.gradingSnapshot || null) };
}

function assertScoresWithinConfig(records, config) {
  const maxima = {
    ca1: config.caCount >= 1 ? config.caMarks[0] : 0,
    ca2: config.caCount >= 2 ? config.caMarks[1] : 0,
    ca3: config.caCount >= 3 ? config.caMarks[2] : 0,
    exam: config.examMarks,
  };
  for (const record of records) {
    for (const [field, maximum] of Object.entries(maxima)) {
      const value = record[field];
      if (!Number.isInteger(value) || value < 0 || value > maximum) {
        throw httpError(400, `${field.toUpperCase()} maximum is ${maximum} for this assessment sheet.`);
      }
    }
  }
}


// Teachers may only see scores for class + subject pairs assigned to them.
function limitToTeacher(filter, user) {
  if (user.role !== 'teacher') {
    return;
  }

  filter.add(
    `exists (
       select 1 from teacher_assignments ta
        where ta.teacher_id = ?
          and ta.class_id = a.class_id
          and ta.subject_id = a.subject_id
          and ta.status = 'active'
     )`,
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

  limitToTeacher(filter, req.user);

  if (year) filter.add('a.academic_year = ?', year);
  if (term) filter.add('a.term = ?', term);
  if (classId) filter.add('a.class_id = ?', classId);
  if (subjectId) filter.add('a.subject_id = ?', subjectId);
  if (teacherId && req.user.role === 'admin') filter.add('a.teacher_id = ?', teacherId);

  const fromClause = `
    from assessments a
    join students s   on s.id = a.student_id
    join classes c    on c.id = a.class_id
    join subjects sub on sub.id = a.subject_id
    left join users t on t.id = a.teacher_id
    left join assessment_sheets sh
           on sh.class_id = a.class_id and sh.subject_id = a.subject_id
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
            sh.grading_snapshot                as "gradingSnapshot"
       ${fromClause}
      order by a.updated_at desc
      limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows.map(withGrade), total: count.total, page, limit });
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
    `select id, status, review_note as "reviewNote",
            grading_snapshot as "gradingSnapshot",
            submitted_at as "submittedAt", reviewed_at as "reviewedAt"
       from assessment_sheets
      where class_id = $1 and subject_id = $2 and academic_year = $3 and term = $4`,
    [classId, subjectId, year, term]
  );

  const classInfo = await queryOne('select level from classes where id = $1', [classId]);
  const savedConfig = classInfo
    ? await queryOne('select config from grading_level_settings where level = $1', [classInfo.level])
    : null;
  const gradingConfig = sheet?.gradingSnapshot
    || (savedConfig?.config ? validateLevelConfig(savedConfig.config) : DEFAULT_GRADING_CONFIG);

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
             and a.subject_id = $2
             and a.academic_year = $3
             and a.term = $4
       left join assessment_drafts d
              on d.student_id = s.id
             and d.sheet_id = $5
      where s.class_id = $1
        and s.status = 'Active'
        and exists (select 1 from class_subjects cs where cs.class_id = $1 and cs.subject_id = $2 and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id))
      order by s.full_name`,
    [classId, subjectId, year, term, sheet?.id || null]
  );

  const data = rows.map((row) => {
    const complete = SCORE_FIELDS.every((field) => Number.isInteger(row[field]));

    return complete
      ? { ...withGrade({ ...row, total: SCORE_FIELDS.reduce((sum, field) => sum + row[field], 0), gradingSnapshot: gradingConfig }), gradingSnapshot: gradingConfig }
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

  const inClass = await queryOne(
    `select count(*)::int as total from students s
      where s.class_id = $1 and s.id = any($2)
        and exists (select 1 from class_subjects cs where cs.class_id = $1 and cs.subject_id = $3 and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id))`,
    [input.classId, studentIds, input.subjectId]
  );

  if (inClass.total !== studentIds.length) {
    throw httpError(400, 'Some students do not belong to the selected class.');
  }

  const subject = await queryOne('select name from subjects where id = $1', [input.subjectId]);
  const classRow = await queryOne('select name from classes where id = $1', [input.classId]);

  if (!subject || !classRow) {
    throw httpError(404, 'Class or subject not found.');
  }

  // Record who is responsible for the scores.
  let teacherId = req.user.id;

  if (req.user.role === 'admin') {
    const assigned = await queryOne(
      `select teacher_id from teacher_assignments
        where class_id = $1 and subject_id = $2 and status = 'active'
        limit 1`,
      [input.classId, input.subjectId]
    );

    teacherId = assigned?.teacher_id || req.user.id;
  }

  const result = await transaction(async (client) => {
    // Submitted and approved sheets are locked. (The score page now uses Save draft / Submit;
    // this older route stays for compatibility and follows the same locks.)
    const { config } = await loadGradingConfigForClass(client, input.classId);
    const { rows: [sheet] } = await client.query(
      `insert into assessment_sheets
         (class_id, subject_id, academic_year, term, status, grading_snapshot)
       values ($1, $2, $3, $4, 'draft', $5::jsonb)
       on conflict (class_id, subject_id, academic_year, term)
       do update set updated_at = now()
       returning status, grading_snapshot as "gradingSnapshot"`,
      [input.classId, input.subjectId, input.year, input.term, JSON.stringify(config)]
    );

    if (!isOpenForEntry(sheet.status)) {
      throw httpError(409, 'These scores are submitted or approved and locked. Ask an administrator to return the sheet or record a correction.');
    }

    assertScoresWithinConfig(input.records, sheet.gradingSnapshot || LEGACY_GRADING_CONFIG);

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
