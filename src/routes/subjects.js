import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { SqlFilter } from '../utils/filters.js';

const router = Router();


const subjectSchema = z.object({
  name: z.string().trim().min(1),
  code: z.string().trim().min(1).transform((code) => code.toUpperCase()),
  description: z.string().trim().default(''),
  levels: z.array(z.string().trim().min(1).max(60)).min(1, 'Choose at least one section'),
  status: z.enum(['active', 'inactive']).default('active'),
});

const SUBJECT_COLUMNS = 'id, name, code, description, levels, status';

async function validateSubjectSections(levels, schoolId) {
  const { rows } = await query(
    "select name from school_sections where school_id = $1 and status = 'active' and name = any($2::text[])",
    [schoolId, levels]
  );
  if (rows.length !== new Set(levels).size) {
    throw httpError(400, 'Some selected sections are not active in this school.');
  }
}



router.get('/', async (req, res) => {
  const filter = new SqlFilter();
  filter.add('school_id = ?', req.user.schoolId);

  if (req.query.q) filter.add('(name ilike ? or code ilike ?)', `%${req.query.q}%`);
  if (req.query.level) filter.add('? = any(levels)', req.query.level);
  if (req.query.status) filter.add('status = ?', req.query.status);

  const { rows } = await query(
    `select ${SUBJECT_COLUMNS} from subjects ${filter.where} order by name`,
    filter.params
  );

  res.json({ data: rows });
});


// Classes that offer this subject (chosen directly or through a teacher assignment).
router.get('/:id/classes', async (req, res) => {
  const { rows } = await query(
    `select distinct c.id, c.name, c.level
       from classes c
      where c.school_id = $1 and c.id in (
              select class_id from class_subjects where school_id = $1 and subject_id = $2
              union
              select class_id from teacher_assignments where school_id = $1 and subject_id = $2
            )
      order by c.name`,
    [req.user.schoolId, req.params.id]
  );

  res.json({ data: rows });
});


router.post('/', adminOnly, async (req, res) => {
  const subject = subjectSchema.parse(req.body);
  await validateSubjectSections(subject.levels, req.user.schoolId);

  const created = await queryOne(
    `insert into subjects (school_id, name, code, description, levels, status)
     values ($1, $2, $3, $4, $5, $6)
     returning ${SUBJECT_COLUMNS}`,
    [req.user.schoolId, subject.name, subject.code, subject.description, subject.levels, subject.status]
  );

  await logActivity(req.user, 'Subject created', subject.name);

  res.status(201).json(created);
});


router.put('/:id', adminOnly, async (req, res) => {
  const subject = subjectSchema.parse(req.body);
  await validateSubjectSections(subject.levels, req.user.schoolId);

  const updated = await queryOne(
    `update subjects
        set name = $1, code = $2, description = $3, levels = $4, status = $5
      where school_id = $6 and id = $7
      returning ${SUBJECT_COLUMNS}`,
    [subject.name, subject.code, subject.description, subject.levels, subject.status, req.user.schoolId, req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Subject not found.');
  }

  await logActivity(req.user, 'Subject updated', subject.name);

  res.json(updated);
});


router.delete('/:id', adminOnly, async (req, res) => {
  const scores = await queryOne(
    'select count(*)::int as total from assessments where school_id = $1 and subject_id = $2',
    [req.user.schoolId, req.params.id]
  );

  if (scores.total > 0) {
    throw httpError(
      409,
      `This subject has ${scores.total} assessment record(s) and cannot be deleted. Mark it inactive instead.`
    );
  }

  const removed = await queryOne('delete from subjects where school_id = $1 and id = $2 returning name', [req.user.schoolId, req.params.id]);

  if (!removed) {
    throw httpError(404, 'Subject not found.');
  }

  await logActivity(req.user, 'Subject deleted', removed.name);

  res.json({ ok: true });
});


export default router;
