import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { adminOnly, requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canTeach } from '../utils/access.js';
import { SqlFilter, getPagination } from '../utils/filters.js';
import { loadSheetStatuses } from '../utils/insights.js';
import { saveOfficialScores } from '../utils/resultsStore.js';
import {
  SCORE_FIELDS,
  STATUS_LABELS,
  isAwaitingCompletion,
  isOpenForEntry,
  statusAfterSubmit,
  assessmentSheetInsertParams,
} from '../utils/sheetRules.js';
import { getLevelGradingConfig, validateScoreRecord } from '../utils/gradingConfig.js';

const router = Router();
router.use(requireRole('admin', 'teacher'));

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}


// ---------------------------------------------------------------
// Validation
// ---------------------------------------------------------------
const termSchema = z.enum(['First Term', 'Second Term', 'Third Term']);

const scoreSchema = () => z
  .number({ invalid_type_error: 'Scores must be numbers' })
  .int('Whole numbers only')
  .min(0)
  .max(100, 'Maximum is 100');

const keyShape = {
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  year: z.string().min(4),
  term: termSchema,
};

const fullRecord = z.object({
  studentId: z.string().uuid(),
  ca1: scoreSchema(),
  ca2: scoreSchema(),
  ca3: scoreSchema(),
  exam: scoreSchema(),
});

// Submitted sheets may contain missing components. NULL is not a score of zero.
const submittedRecord = z.object({
  studentId: z.string().uuid(),
  ca1: scoreSchema().nullable(),
  ca2: scoreSchema().nullable(),
  ca3: scoreSchema().nullable(),
  exam: scoreSchema().nullable(),
});

// Drafts may have empty boxes.
const draftRecord = z.object({
  studentId: z.string().uuid(),
  ca1: scoreSchema().nullable().optional(),
  ca2: scoreSchema().nullable().optional(),
  ca3: scoreSchema().nullable().optional(),
  exam: scoreSchema().nullable().optional(),
});

const draftSchema = z.object({ ...keyShape, records: z.array(draftRecord).min(1).max(500) });
const submitSchema = z.object({ ...keyShape, records: z.array(submittedRecord).min(1).max(500) });

const reviewSchema = z.object({
  ...keyShape,
  decision: z.enum(['approve', 'return']),
  note: z.string().trim().max(500).default(''),
});

const correctSchema = z.object({
  ...keyShape,
  reason: z.string().trim().min(5, 'Explain the reason for the correction (at least 5 characters).').max(500),
  // Admin corrections may intentionally clear a score. NULL remains distinct from zero.
  records: z.array(submittedRecord).min(1).max(500),
});


// ---------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------
const SHEET_BY_KEY = `
  select id, status, review_note as "reviewNote", grading_config as "gradingConfig"
    from assessment_sheets
   where school_id = $1 and class_id = $2 and subject_id = $3
     and academic_year = $4 and term = $5`;

const keyParams = (input, schoolId) => [schoolId, input.classId, input.subjectId, input.year, input.term];

async function gradingConfigFor(input) {
  const sheet = await queryOne(
    `select grading_config as "gradingConfig"
       from assessment_sheets
      where school_id = $1 and class_id = $2 and subject_id = $3
        and academic_year = $4 and term = $5`,
    keyParams(input, currentSchoolId())
  );
  if (sheet?.gradingConfig) return sheet.gradingConfig;
  const classRow = await queryOne(
    'select level from classes where school_id = $1 and id = $2',
    [currentSchoolId(), input.classId]
  );
  if (!classRow) throw httpError(404, 'Class not found.');
  return getLevelGradingConfig(classRow.level);
}

function assertConfiguredScores(records, config, options = {}) {
  const errors = records.flatMap((record) => validateScoreRecord(record, config, options));
  if (errors.length) throw httpError(400, [...new Set(errors)].join(' '));
}

async function assertCanWork(user, input) {
  if (!(await canTeach(user, input.classId, input.subjectId))) {
    throw httpError(403, 'You can only work on the classes and subjects assigned to you.');
  }
}

function assertNoDuplicates(records) {
  if (new Set(records.map((record) => record.studentId)).size !== records.length) {
    throw httpError(400, 'A student appears more than once in this sheet.');
  }
}

function lockedMessage(status) {
  return status === 'approved'
    ? 'These results are approved and locked. An administrator can record a correction.'
    : 'These scores are waiting for approval. Ask an administrator to return the sheet if you need to change them.';
}

async function activeStudents(classId, subjectId, schoolId, client = null) {
  const sql = `select s.id, s.full_name as name, s.admission_no as "admissionNo"
                 from students s
                where s.school_id = $1 and s.class_id = $2 and s.status = 'Active'
                  and exists (
                    select 1 from class_subjects cs
                     where cs.school_id = $1 and cs.class_id = $2 and cs.subject_id = $3
                       and (cs.subject_type = 'general' or s.elective_subject_id = cs.subject_id)
                  )
                order by s.full_name`;

  return client
    ? (await client.query(sql, [schoolId, classId, subjectId])).rows
    : (await query(sql, [schoolId, classId, subjectId])).rows;
}

// Creates the sheet if needed, and locks its row until the transaction ends.
async function openSheet(client, input, gradingConfig) {
  const { rows } = await client.query(
    `insert into assessment_sheets (school_id, class_id, subject_id, academic_year, term, status, grading_config)
     values ($1, $2, $3, $4, $5, 'draft', $6::jsonb)
     on conflict (school_id, class_id, subject_id, academic_year, term)
     do update set grading_config = coalesce(assessment_sheets.grading_config, excluded.grading_config),
                   updated_at = now()
     returning id, status, review_note as "reviewNote", grading_config as "gradingConfig"`,
    assessmentSheetInsertParams(input, currentSchoolId(), gradingConfig)
  );

  return rows[0];
}

export async function describeSheet(input, client = null) {
  const schoolId = currentSchoolId();
  const readOne = async (sql, params) => client
    ? (await client.query(sql, params)).rows[0]
    : queryOne(sql, params);
  const [classRow, subjectRow] = await Promise.all([
    readOne('select name from classes where school_id = $1 and id = $2', [schoolId, input.classId]),
    readOne('select name from subjects where school_id = $1 and id = $2', [schoolId, input.subjectId]),
  ]);

  return `${classRow?.name || 'Class'}, ${subjectRow?.name || 'Subject'}, ${input.term} ${input.year}`;
}


// ---------------------------------------------------------------
// Save a draft (some boxes may be empty). Nothing here reaches report cards.
// ---------------------------------------------------------------
router.put('/draft', async (req, res) => {
  const input = draftSchema.parse(req.body);

  await assertCanWork(req.user, input);
  assertNoDuplicates(input.records);

  const gradingConfig = await gradingConfigFor(input);
  assertConfiguredScores(input.records, gradingConfig, { draft: true });

  const students = await activeStudents(input.classId, input.subjectId, currentSchoolId());
  const allowed = new Set(students.map((student) => student.id));

  if (input.records.some((record) => !allowed.has(record.studentId))) {
    throw httpError(400, 'Some students are not active members of this class.');
  }

  const filled = [];
  const blank = [];

  for (const record of input.records) {
    const values = SCORE_FIELDS.map((field) => record[field] ?? null);

    (values.every((value) => value === null) ? blank : filled).push({ studentId: record.studentId, values });
  }

  const result = await transaction(async (client) => {
    const sheet = await openSheet(client, input, gradingConfig);

    if (!isOpenForEntry(sheet.status)) {
      throw httpError(409, lockedMessage(sheet.status));
    }

    if (filled.length > 0) {
      await client.query(
        `insert into assessment_drafts (school_id, sheet_id, student_id, ca1, ca2, ca3, exam, updated_by)
         select $1::uuid, $2::uuid, r.student_id, r.ca1, r.ca2, r.ca3, r.exam, $3::uuid
           from unnest($4::uuid[], $5::int[], $6::int[], $7::int[], $8::int[])
                as r(student_id, ca1, ca2, ca3, exam)
         on conflict (school_id, sheet_id, student_id)
         do update set ca1 = excluded.ca1, ca2 = excluded.ca2, ca3 = excluded.ca3,
                       exam = excluded.exam, updated_by = excluded.updated_by, updated_at = now()`,
        [
          currentSchoolId(),
          sheet.id,
          req.user.id,
          filled.map((row) => row.studentId),
          filled.map((row) => row.values[0]),
          filled.map((row) => row.values[1]),
          filled.map((row) => row.values[2]),
          filled.map((row) => row.values[3]),
        ]
      );
    }

    if (blank.length > 0) {
      await client.query(
        'delete from assessment_drafts where school_id = $1 and sheet_id = $2 and student_id = any($3)',
        [currentSchoolId(), sheet.id, blank.map((row) => row.studentId)]
      );
    }

    await logActivity(
      req.user,
      'Assessment draft saved',
      `${await describeSheet(input, client)}: ${filled.length} student(s)`,
      client
    );

    return { saved: filled.length, cleared: blank.length, status: sheet.status };
  });

  res.json(result);
});


// ---------------------------------------------------------------
// Submit a finished sheet. Every active student needs all four scores.
// ---------------------------------------------------------------
router.post('/submit', async (req, res) => {
  const input = submitSchema.parse(req.body);

  await assertCanWork(req.user, input);
  assertNoDuplicates(input.records);

  const gradingConfig = await gradingConfigFor(input);
  assertConfiguredScores(input.records, gradingConfig, { allowMissing: true });

  const students = await activeStudents(input.classId, input.subjectId, currentSchoolId());
  const allowed = new Set(students.map((student) => student.id));

  if (input.records.some((record) => !allowed.has(record.studentId))) {
    throw httpError(400, 'Some students are not active members of this class.');
  }

  const hasMissingScores = input.records.some((record) =>
    SCORE_FIELDS.some((field) => record[field] == null)
  );

  const settings = await queryOne(
    'select require_approval as "requireApproval" from settings where school_id = $1',
    [currentSchoolId()]
  );
  // Incomplete teacher submissions always require an administrator's explicit approval.
  const status = statusAfterSubmit({
    role: req.user.role,
    requireApproval: settings.requireApproval || hasMissingScores,
  });

  // Who gets credit for the scores: the assigned teacher (admins enter on their behalf).
  let teacherId = req.user.id;

  if (req.user.role === 'admin') {
    const assigned = await queryOne(
      `select teacher_id from teacher_assignments
        where school_id = $1 and class_id = $2 and subject_id = $3
          and status = 'active' and academic_year = $4
        limit 1`,
      [currentSchoolId(), input.classId, input.subjectId, input.year]
    );

    teacherId = assigned?.teacher_id || null;
  }

  const result = await transaction(async (client) => {
    const sheet = await openSheet(client, input, gradingConfig);

    if (!isOpenForEntry(sheet.status)) {
      throw httpError(409, lockedMessage(sheet.status));
    }

    const reason = sheet.status === 'returned'
      ? `Resubmitted after it was returned${sheet.reviewNote ? `: ${sheet.reviewNote}` : ''}`
      : '';

    const saved = await saveOfficialScores(client, {
      ...input,
      teacherId,
      user: req.user,
      reason,
    });

    await client.query(
      'delete from assessment_drafts where school_id = $1 and sheet_id = $2',
      [currentSchoolId(), sheet.id]
    );

    await client.query(
      `update assessment_sheets
          set status = $3,
              submitted_by = $4,
              submitted_at = now(),
              reviewed_by = case when $3::text = 'approved' and $5::boolean then $4::uuid else null end,
              reviewed_at = case when $3::text = 'approved' then now() else null end,
              updated_at = now()
        where school_id = $1 and id = $2`,
      [currentSchoolId(), sheet.id, status, req.user.id, req.user.role === 'admin']
    );

    await logActivity(
      req.user,
      'Assessment submitted',
      `${await describeSheet(input, client)}: ${input.records.length} student(s), ${STATUS_LABELS[status].toLowerCase()}`,
      client
    );

    return { ...saved, status };
  });

  res.json(result);
});


// ---------------------------------------------------------------
// Approve a submitted sheet, or send it back to the teacher (admin only)
// ---------------------------------------------------------------
router.post('/review', adminOnly, async (req, res) => {
  const input = reviewSchema.parse(req.body);
  const approving = input.decision === 'approve';

  if (!approving && input.note.length < 3) {
    throw httpError(400, 'Tell the teacher what to fix (at least 3 characters).');
  }

  const sheet = await queryOne(SHEET_BY_KEY, keyParams(input, currentSchoolId()));

  if (!sheet) {
    throw httpError(404, 'No scores have been saved for this class and subject yet.');
  }

  if (approving && sheet.status !== 'submitted') {
    throw httpError(409, `Only submitted scores can be approved. This sheet is: ${STATUS_LABELS[sheet.status].toLowerCase()}.`);
  }

  if (!approving && !['submitted', 'approved'].includes(sheet.status)) {
    throw httpError(409, `Only submitted or approved scores can be returned. This sheet is: ${STATUS_LABELS[sheet.status].toLowerCase()}.`);
  }

  const status = approving ? 'approved' : 'returned';

  await query(
    `update assessment_sheets
        set status = $3, reviewed_by = $4, reviewed_at = now(), review_note = $5, updated_at = now()
      where school_id = $1 and id = $2`,
    [currentSchoolId(), sheet.id, status, req.user.id, input.note]
  );

  await logActivity(
    req.user,
    approving ? 'Results approved' : 'Results returned',
    `${await describeSheet(input)}${input.note ? `. Note: ${input.note}` : ''}`
  );

  res.json({ status });
});


// ---------------------------------------------------------------
// Correct scores of a submitted or approved sheet (admin only). Needs a reason,
// and every changed score is written to the corrections record.
// ---------------------------------------------------------------
router.post('/correct', adminOnly, async (req, res) => {
  const input = correctSchema.parse(req.body);

  assertNoDuplicates(input.records);

  const sheet = await queryOne(SHEET_BY_KEY, keyParams(input, currentSchoolId()));

  if (!sheet || isOpenForEntry(sheet.status)) {
    throw httpError(409, 'This sheet is still open. Correct it with normal score entry, then submit it.');
  }

  const correctionConfig = sheet.gradingConfig || await gradingConfigFor(input);
  assertConfiguredScores(input.records, correctionConfig, { allowMissing: true });

  const { rows: allowedRows } = await query(
    `select id from students
      where school_id = $1 and id = any($2)
        and (class_id = $3
             or id in (select student_id from assessments
                        where school_id = $1 and subject_id = $4
                          and academic_year = $5 and term = $6))`,
    [currentSchoolId(), input.records.map((record) => record.studentId), input.classId, input.subjectId, input.year, input.term]
  );

  if (allowedRows.length !== input.records.length) {
    throw httpError(400, 'Some students do not belong to this class and period.');
  }

  const assigned = await queryOne(
    `select teacher_id from teacher_assignments
      where school_id = $1 and class_id = $2 and subject_id = $3
        and status = 'active' and academic_year = $4
      limit 1`,
    [currentSchoolId(), input.classId, input.subjectId, input.year]
  );

  const result = await transaction(async (client) => {
    const saved = await saveOfficialScores(client, {
      ...input,
      teacherId: assigned?.teacher_id || null,
      user: req.user,
      reason: input.reason,
    });

    if (saved.corrected === 0 && saved.created === 0) {
      throw httpError(400, 'No scores were changed.');
    }

    await client.query(
      'update assessment_sheets set updated_at = now() where school_id = $1 and id = $2',
      [currentSchoolId(), sheet.id]
    );

    await logActivity(
      req.user,
      'Result corrected',
      `${await describeSheet(input, client)}: ${saved.corrected} score set(s) changed. Reason: ${input.reason}`,
      client
    );

    return saved;
  });

  res.json(result);
});


// ---------------------------------------------------------------
// Where every score sheet stands (admins see all, teachers see their own)
// ---------------------------------------------------------------
router.get('/status', async (req, res) => {
  const settings = await queryOne(
    'select academic_year as year, current_term as term from settings where school_id = $1',
    [currentSchoolId()]
  );

  const { year, term } = z.object({
    year: z.string().min(4).default(settings.year),
    term: termSchema.default(settings.term),
  }).parse(req.query);

  const sheets = await loadSheetStatuses({
    year,
    term,
    teacherId: req.user.role === 'teacher' ? req.user.id : null,
  });

  // Classes with no students have nothing to score.
  const withStudents = sheets.filter((sheet) => sheet.students > 0);

  const summary = {
    total: withStudents.length,
    notStarted: withStudents.filter((sheet) => sheet.status === 'not_started').length,
    draft: withStudents.filter((sheet) => sheet.status === 'draft').length,
    returned: withStudents.filter((sheet) => sheet.status === 'returned').length,
    submitted: withStudents.filter((sheet) => sheet.status === 'submitted').length,
    approved: withStudents.filter((sheet) => sheet.status === 'approved').length,
    awaitingCompletion: withStudents.filter((sheet) => isAwaitingCompletion(sheet.status)).length,
  };

  res.json({ year, term, summary, data: withStudents });
});


// ---------------------------------------------------------------
// Record of corrections (admin only)
// ---------------------------------------------------------------
router.get('/corrections', adminOnly, async (req, res) => {
  const { page, limit, offset } = getPagination(req, 100);
  const { year, term, classId, subjectId } = req.query;

  const filter = new SqlFilter();
  filter.add('rc.school_id = ?', currentSchoolId());

  if (year) filter.add('rc.academic_year = ?', year);
  if (term) filter.add('rc.term = ?', term);
  if (classId) filter.add('rc.class_id = ?', classId);
  if (subjectId) filter.add('rc.subject_id = ?', subjectId);

  const count = await queryOne(
    `select count(*)::int as total from result_corrections rc ${filter.where}`,
    filter.params
  );

  const params = [...filter.params, limit, offset];

  const { rows } = await query(
    `select rc.id,
            rc.student_name as "studentName", rc.admission_no as "admissionNo",
            rc.class_name as "className", rc.subject_name as "subjectName",
            rc.academic_year as year, rc.term,
            rc.old_ca1 as "oldCa1", rc.old_ca2 as "oldCa2", rc.old_ca3 as "oldCa3", rc.old_exam as "oldExam",
            rc.new_ca1 as "newCa1", rc.new_ca2 as "newCa2", rc.new_ca3 as "newCa3", rc.new_exam as "newExam",
            rc.reason, rc.changed_by_name as "changedByName", rc.created_at as "createdAt"
       from result_corrections rc
       ${filter.where}
      order by rc.created_at desc
      limit $${params.length - 1} offset $${params.length}`,
    params
  );

  res.json({ data: rows, total: count.total, page, limit });
});


export default router;
