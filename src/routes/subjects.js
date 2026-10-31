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
  levels: z.array(z.enum(['Nursery', 'Primary', 'JSS', 'SSS'])).min(1, 'Choose at least one level'),
  status: z.enum(['active', 'inactive']).default('active'),
});

const SUBJECT_COLUMNS = 'id, name, code, description, levels, status';


router.get('/', async (req, res) => {
  const filter = new SqlFilter();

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
      where c.id in (
              select class_id from class_subjects where subject_id = $1
              union
              select class_id from teacher_assignments where subject_id = $1
            )
      order by c.name`,
    [req.params.id]
  );

  res.json({ data: rows });
});


router.post('/', adminOnly, async (req, res) => {
  const subject = subjectSchema.parse(req.body);

  const created = await queryOne(
    `insert into subjects (name, code, description, levels, status)
     values ($1, $2, $3, $4, $5)
     returning ${SUBJECT_COLUMNS}`,
    [subject.name, subject.code, subject.description, subject.levels, subject.status]
  );

  await logActivity(req.user, 'Subject created', subject.name);

  res.status(201).json(created);
});


router.put('/:id', adminOnly, async (req, res) => {
  const subject = subjectSchema.parse(req.body);

  const updated = await queryOne(
    `update subjects
        set name = $1, code = $2, description = $3, levels = $4, status = $5
      where id = $6
      returning ${SUBJECT_COLUMNS}`,
    [subject.name, subject.code, subject.description, subject.levels, subject.status, req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Subject not found.');
  }

  await logActivity(req.user, 'Subject updated', subject.name);

  res.json(updated);
});


router.delete('/:id', adminOnly, async (req, res) => {
  const removed = await transaction(async (client) => {
    const result = await client.query(
      'select id, name from subjects where id = $1 for update',
      [req.params.id]
    );
    const subject = result.rows[0];

    if (!subject) {
      throw httpError(404, 'Subject not found.');
    }

    const linked = await client.query(
      `select
         exists(select 1 from assessments where subject_id = $1) as has_assessments,
         exists(select 1 from assessment_sheets where subject_id = $1) as has_sheets,
         exists(select 1 from class_subjects where subject_id = $1) as has_class_links,
         exists(select 1 from teacher_assignments where subject_id = $1) as has_assignments,
         exists(select 1 from students where elective_subject_id = $1) as has_elective_students,
         exists(select 1 from exam_papers where subject_id = $1) as has_exam_papers,
         exists(select 1 from attendance_requests where subject_id = $1) as has_attendance_requests,
         exists(select 1 from result_corrections where subject_id = $1) as has_corrections`,
      [subject.id]
    );

    if (Object.values(linked.rows[0]).some(Boolean)) {
      throw httpError(
        409,
        'This subject is linked to classes, students, teachers, exams or academic records. Mark it inactive instead of deleting it.'
      );
    }

    await client.query('delete from subjects where id = $1', [subject.id]);
    return subject;
  });

  await logActivity(req.user, 'Subject deleted', removed.name);
  res.json({ ok: true });
});


export default router;
