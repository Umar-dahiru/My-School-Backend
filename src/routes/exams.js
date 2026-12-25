import { Router } from 'express';
import { requireFeature as defaultRequireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { adminOnly, requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canTeach } from '../utils/access.js';
import { SqlFilter } from '../utils/filters.js';
import { streamExamPdf } from '../utils/examPdf.js';
import { createZip } from '../utils/zipWriter.js';
import { renderToBuffer, sendZip } from '../utils/pdfBuffer.js';

export function createExamPapersRouter(dependencies = {}) {
  const { requireFeature = defaultRequireFeature } = dependencies;
  const router = Router();
  router.use(requireRole('admin', 'teacher'));

  // This optional module is available only with an active school subscription.
  router.use(requireFeature(FEATURE_KEYS.EXAM_PAPERS));

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}


// ---------------------------------------------------------------
// Validation
// ---------------------------------------------------------------
const termSchema = z.enum(['First Term', 'Second Term', 'Third Term']);

const questionSchema = z.object({
  section: z.enum(['objective', 'theory']),
  body: z.string().trim().min(1, 'Write the question').max(2000),
  marks: z.number().int().min(1, 'Marks must be at least 1').max(100),
  optionA: z.string().trim().max(500).default(''),
  optionB: z.string().trim().max(500).default(''),
  optionC: z.string().trim().max(500).default(''),
  optionD: z.string().trim().max(500).default(''),
  answer: z.enum(['', 'A', 'B', 'C', 'D']).default(''),
});

const paperFields = {
  title: z.string().trim().min(1, 'Enter a title').max(150),
  durationMinutes: z.number().int().min(5).max(600).nullable().optional(),
  instructions: z.string().trim().max(2000).default(''),
  questions: z.array(questionSchema).max(200),
};

const createSchema = z.object({
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  year: z.string().min(4),
  term: termSchema,
  ...paperFields,
});

const updateSchema = z.object(paperFields);


/**
 * Objective questions need at least options A and B, and the answer (if given)
 * must be one of the options that was filled in.
 */
function checkQuestions(questions) {
  let number = 0;

  questions
    .filter((question) => question.section === 'objective')
    .forEach((question) => {
      number += 1;

      if (!question.optionA || !question.optionB) {
        throw httpError(400, `Objective question ${number} needs at least options A and B.`);
      }

      if (question.answer && !question[`option${question.answer}`]) {
        throw httpError(400, `Objective question ${number}: the correct answer points to an empty option.`);
      }
    });
}


// Objective questions first, then theory; numbered in that order.
function ordered(questions) {
  return [
    ...questions.filter((question) => question.section === 'objective'),
    ...questions.filter((question) => question.section === 'theory'),
  ];
}


// ---------------------------------------------------------------
// SQL
// ---------------------------------------------------------------
const SELECT_PAPER = `
  select p.id,
         p.title,
         p.class_id        as "classId",
         c.name            as "className",
         p.subject_id      as "subjectId",
         sub.name          as "subjectName",
         p.academic_year   as "year",
         p.term,
         p.duration_minutes as "durationMinutes",
         p.instructions,
         p.status,
         p.teacher_id      as "teacherId",
         p.teacher_name    as "teacherName",
         p.submitted_at    as "submittedAt",
         p.updated_at      as "updatedAt",
         (select count(*)::int from exam_questions q where q.school_id = p.school_id and q.paper_id = p.id) as "questionCount",
         (select coalesce(sum(q.marks), 0)::int from exam_questions q where q.school_id = p.school_id and q.paper_id = p.id) as "totalMarks"
    from exam_papers p
    join classes c   on c.id = p.class_id and c.school_id = p.school_id
    join subjects sub on sub.id = p.subject_id and sub.school_id = p.school_id
`;

async function loadPaper(id) {
  const paper = await queryOne(`${SELECT_PAPER} where p.school_id = $1 and p.id = $2`, [currentSchoolId(), id]);

  if (!paper) {
    throw httpError(404, 'Exam paper not found.');
  }

  return paper;
}

async function loadQuestions(paperId) {
  const { rows } = await query(
    `select id, position, section, body, marks,
            option_a as "optionA", option_b as "optionB",
            option_c as "optionC", option_d as "optionD", answer
       from exam_questions
      where school_id = $1 and paper_id = $2
      order by position`,
    [currentSchoolId(), paperId]
  );

  return rows;
}

async function replaceQuestions(client, paperId, questions) {
  await client.query('delete from exam_questions where school_id = $1 and paper_id = $2', [currentSchoolId(), paperId]);

  if (questions.length === 0) {
    return;
  }

  const list = ordered(questions);

  await client.query(
    `insert into exam_questions
            (school_id, paper_id, position, section, body, marks, option_a, option_b, option_c, option_d, answer)
     select $1::uuid, $2::uuid, q.position, q.section, q.body, q.marks, q.a, q.b, q.c, q.d, q.answer
       from unnest($3::int[], $4::text[], $5::text[], $6::int[],
                   $7::text[], $8::text[], $9::text[], $10::text[], $11::text[])
            as q(position, section, body, marks, a, b, c, d, answer)`,
    [
      currentSchoolId(),
      paperId,
      list.map((_, index) => index + 1),
      list.map((q) => q.section),
      list.map((q) => q.body),
      list.map((q) => q.marks),
      list.map((q) => (q.section === 'objective' ? q.optionA : '')),
      list.map((q) => (q.section === 'objective' ? q.optionB : '')),
      list.map((q) => (q.section === 'objective' ? q.optionC : '')),
      list.map((q) => (q.section === 'objective' ? q.optionD : '')),
      list.map((q) => (q.section === 'objective' ? q.answer : '')),
    ]
  );
}


/**
 * Admins can change any paper. A teacher can only change their own paper,
 * and only while it is still a draft.
 */
function assertCanEdit(user, paper) {
  if (user.role === 'admin') {
    return;
  }

  if (paper.teacherId !== user.id) {
    throw httpError(403, 'This is not your exam paper.');
  }

  if (paper.status === 'submitted') {
    throw httpError(409, 'This paper was already submitted. Ask an administrator to reopen it.');
  }
}

function assertCanView(user, paper) {
  if (user.role !== 'admin' && paper.teacherId !== user.id) {
    throw httpError(403, 'This is not your exam paper.');
  }
}


// ---------------------------------------------------------------
// Routes
// ---------------------------------------------------------------

// List papers. Admins see everything; teachers see only their own.
router.get('/', async (req, res) => {
  const filter = new SqlFilter();
  const { year, term, classId, subjectId, status } = req.query;

  filter.add('p.school_id = ?', currentSchoolId());
  if (req.user.role === 'teacher') filter.add('p.teacher_id = ?', req.user.id);
  if (year) filter.add('p.academic_year = ?', year);
  if (term) filter.add('p.term = ?', term);
  if (classId) filter.add('p.class_id = ?', classId);
  if (subjectId) filter.add('p.subject_id = ?', subjectId);
  if (status) filter.add('p.status = ?', status);

  const { rows } = await query(
    `${SELECT_PAPER} ${filter.where} order by p.updated_at desc`,
    filter.params
  );

  res.json({ data: rows });
});


// All submitted papers of a term in one ZIP (admin only). Add ?answers=1 for the answer keys.
router.get('/zip', adminOnly, async (req, res) => {
  const { year, term } = z.object({ year: z.string().min(4), term: termSchema }).parse(req.query);

  const filter = new SqlFilter();

  filter.add('p.school_id = ?', currentSchoolId());
  filter.add('p.academic_year = ?', year);
  filter.add('p.term = ?', term);
  filter.add('p.status = ?', 'submitted');

  const { rows: papers } = await query(
    `${SELECT_PAPER} ${filter.where} order by p.class_id, p.subject_id`,
    filter.params
  );

  if (papers.length === 0) {
    throw httpError(404, 'There are no submitted exam papers for that term.');
  }

  const school = await queryOne(
    `select school_name as "schoolName", short_name as "shortName", address, principal, logo from settings where school_id = $1`,
    [currentSchoolId()]
  );

  const entries = [];
  const skipped = [];

  for (const paper of papers) {
    const questions = ordered(await loadQuestions(paper.id));

    if (questions.length === 0) {
      skipped.push(`${paper.className} - ${paper.subjectName} (no questions)`);
      continue;
    }

    const pdf = await renderToBuffer((out) =>
      streamExamPdf(out, { school, paper, questions, withAnswers: req.query.answers === '1' })
    );

    entries.push({ name: `${paper.className}/${paper.subjectName}.pdf`, data: pdf });
  }

  if (entries.length === 0) {
    throw httpError(404, 'The submitted papers have no questions yet.');
  }

  if (skipped.length > 0) {
    entries.push({ name: '_Not included.txt', data: Buffer.from(`These papers were left out:\n${skipped.join('\n')}\n`) });
  }

  await logActivity(req.user, 'Exam papers zipped', `${term} ${year}: ${entries.length} file(s)`);

  sendZip(res, createZip(entries), `Exam papers ${term} ${year.replace('/', '-')}`);
});


router.get('/:id', async (req, res) => {
  const paper = await loadPaper(req.params.id);

  assertCanView(req.user, paper);

  res.json({ ...paper, questions: await loadQuestions(paper.id) });
});


// Create a paper (saved as a draft).
router.post('/', async (req, res) => {
  const input = createSchema.parse(req.body);

  checkQuestions(input.questions);

  if (!(await canTeach(req.user, input.classId, input.subjectId))) {
    throw httpError(403, 'You can only write papers for your assigned classes and subjects.');
  }

  const existing = await queryOne(
    `select id from exam_papers
      where school_id = $1 and class_id = $2 and subject_id = $3 and academic_year = $4 and term = $5`,
    [currentSchoolId(), input.classId, input.subjectId, input.year, input.term]
  );

  if (existing) {
    throw httpError(409, 'A paper for this class, subject and term already exists. Open it from the list to edit it.');
  }

  const id = await transaction(async (client) => {
    const { rows } = await client.query(
      `insert into exam_papers
              (school_id, teacher_id, teacher_name, class_id, subject_id, academic_year, term,
               title, duration_minutes, instructions)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       returning id`,
      [
        currentSchoolId(), req.user.id, req.user.name, input.classId, input.subjectId, input.year, input.term,
        input.title, input.durationMinutes ?? null, input.instructions,
      ]
    );

    await replaceQuestions(client, rows[0].id, input.questions);

    return rows[0].id;
  });

  const paper = await loadPaper(id);

  await logActivity(req.user, 'Exam paper saved', `${paper.className}, ${paper.subjectName}, ${paper.term} ${paper.year}`);

  res.status(201).json({ id });
});


// Update the title, instructions and questions of a paper.
router.put('/:id', async (req, res) => {
  const input = updateSchema.parse(req.body);
  const paper = await loadPaper(req.params.id);

  assertCanEdit(req.user, paper);
  checkQuestions(input.questions);

  await transaction(async (client) => {
    await client.query(
      `update exam_papers
          set title = $1, duration_minutes = $2, instructions = $3, updated_at = now()
        where school_id = $5 and id = $4`,
      [input.title, input.durationMinutes ?? null, input.instructions, paper.id, currentSchoolId()]
    );

    await replaceQuestions(client, paper.id, input.questions);
  });

  await logActivity(req.user, 'Exam paper saved', `${paper.className}, ${paper.subjectName}, ${paper.term} ${paper.year}`);

  res.json({ ok: true });
});


// Hand the paper in. After this a teacher can no longer edit it.
router.post('/:id/submit', async (req, res) => {
  const paper = await loadPaper(req.params.id);

  assertCanEdit(req.user, paper);

  if (paper.questionCount === 0) {
    throw httpError(400, 'Add at least one question before submitting.');
  }

  await query(
    `update exam_papers set status = 'submitted', submitted_at = now(), updated_at = now() where school_id = $1 and id = $2`,
    [currentSchoolId(), paper.id]
  );

  await logActivity(req.user, 'Exam paper submitted', `${paper.className}, ${paper.subjectName}, ${paper.term} ${paper.year}`);

  res.json({ ok: true });
});


// Let the teacher edit again (admin only).
router.post('/:id/reopen', adminOnly, async (req, res) => {
  const paper = await loadPaper(req.params.id);

  await query(
    `update exam_papers set status = 'draft', submitted_at = null, updated_at = now() where school_id = $1 and id = $2`,
    [currentSchoolId(), paper.id]
  );

  await logActivity(req.user, 'Exam paper reopened', `${paper.className}, ${paper.subjectName}, ${paper.term} ${paper.year}`);

  res.json({ ok: true });
});


router.delete('/:id', async (req, res) => {
  const paper = await loadPaper(req.params.id);

  assertCanEdit(req.user, paper);

  await query('delete from exam_papers where school_id = $1 and id = $2', [currentSchoolId(), paper.id]);

  await logActivity(req.user, 'Exam paper deleted', `${paper.className}, ${paper.subjectName}, ${paper.term} ${paper.year}`);

  res.json({ ok: true });
});


// The exam paper as a PDF (admin only). Add ?answers=1 to include the answer key.
router.get('/:id/pdf', adminOnly, async (req, res) => {
  const paper = await loadPaper(req.params.id);
  const questions = ordered(await loadQuestions(paper.id));

  if (questions.length === 0) {
    throw httpError(400, 'This paper has no questions yet.');
  }

  const school = await queryOne(
    `select school_name as "schoolName", short_name as "shortName", address, principal, logo from settings where school_id = $1`,
    [currentSchoolId()]
  );

  await logActivity(req.user, 'Exam paper exported', `${paper.className}, ${paper.subjectName}, ${paper.term} ${paper.year}`);

  streamExamPdf(res, { school, paper, questions, withAnswers: req.query.answers === '1' });
});


  return router;
}

export default createExamPapersRouter();
