import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { SqlFilter } from '../utils/filters.js';

const router = Router();


const classSchema = z.object({
  name: z.string().trim().min(1),
  level: z.enum(['Nursery', 'Primary', 'JSS', 'SSS']),
  classTeacherId: z.preprocess(
    (value) => (value === '' ? null : value),
    z.string().uuid().nullable().optional()
  ),
  status: z.enum(['active', 'inactive']).default('active'),
});

const SELECT_CLASS = `
  select c.id,
         c.name,
         c.level,
         c.class_teacher_id  as "classTeacherId",
         u.name              as "classTeacherName",
         c.status,
         (select count(*)::int from students s where s.class_id = c.id) as "studentCount"
    from classes c
    left join users u on u.id = c.class_teacher_id
`;


router.get('/', async (req, res) => {
  const filter = new SqlFilter();

  if (req.user.role === 'teacher') {
    filter.add(
      `c.id in (
         select class_id from teacher_assignments
          where teacher_id = ? and status = 'active'
       )`,
      req.user.id
    );
  }

  if (req.query.q) filter.add('c.name ilike ?', `%${req.query.q}%`);
  if (req.query.level) filter.add('c.level = ?', req.query.level);

  const { rows } = await query(
    `${SELECT_CLASS}
     ${filter.where}
     order by array_position(array['Nursery', 'Primary', 'JSS', 'SSS'], c.level), c.name`,
    filter.params
  );

  res.json({ data: rows });
});


router.get('/:id', async (req, res) => {
  const classRow = await queryOne(`${SELECT_CLASS} where c.id = $1`, [req.params.id]);

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  if (!(await canViewClass(req.user, classRow.id))) {
    throw httpError(403, 'This is not one of your classes.');
  }

  const { rows: students } = await query(
    `select id,
            admission_no as "admissionNo",
            concat_ws(' ', first_name, middle_name, last_name) as name,
            gender,
            status
       from students
      where class_id = $1
      order by last_name, first_name`,
    [classRow.id]
  );

  const { rows: teachers } = await query(
    `select ta.teacher_id as "teacherId",
            u.name        as "teacherName",
            s.id          as "subjectId",
            s.name        as "subjectName"
       from teacher_assignments ta
       join users u on u.id = ta.teacher_id
       join subjects s on s.id = ta.subject_id
      where ta.class_id = $1 and ta.status = 'active'
      order by s.name`,
    [classRow.id]
  );

  const { rows: subjects } = await query(
    `select s.id, s.name, s.code
       from class_subjects cs
       join subjects s on s.id = cs.subject_id
      where cs.class_id = $1
      order by s.name`,
    [classRow.id]
  );

  res.json({ ...classRow, students, teachers, subjects });
});


router.post('/', adminOnly, async (req, res) => {
  const input = classSchema.parse(req.body);

  const created = await queryOne(
    `insert into classes (name, level, class_teacher_id, status)
     values ($1, $2, $3, $4)
     returning id`,
    [input.name, input.level, input.classTeacherId || null, input.status]
  );

  await logActivity(req.user, 'Class created', input.name);

  res.status(201).json(await queryOne(`${SELECT_CLASS} where c.id = $1`, [created.id]));
});


router.put('/:id', adminOnly, async (req, res) => {
  const input = classSchema.parse(req.body);

  const updated = await queryOne(
    `update classes
        set name = $1, level = $2, class_teacher_id = $3, status = $4
      where id = $5
      returning id`,
    [input.name, input.level, input.classTeacherId || null, input.status, req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Class not found.');
  }

  await logActivity(req.user, 'Class updated', input.name);

  res.json(await queryOne(`${SELECT_CLASS} where c.id = $1`, [updated.id]));
});


// Choose which subjects a class offers.
router.put('/:id/subjects', adminOnly, async (req, res) => {
  const { subjectIds } = z.object({ subjectIds: z.array(z.string().uuid()) }).parse(req.body);

  const classRow = await queryOne('select name from classes where id = $1', [req.params.id]);

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  await transaction(async (client) => {
    await client.query('delete from class_subjects where class_id = $1', [req.params.id]);

    if (subjectIds.length > 0) {
      await client.query(
        'insert into class_subjects (class_id, subject_id) select $1, unnest($2::uuid[])',
        [req.params.id, subjectIds]
      );
    }
  });

  await logActivity(req.user, 'Class subjects updated', `${classRow.name}: ${subjectIds.length} subject(s)`);

  res.json({ ok: true });
});


router.delete('/:id', adminOnly, async (req, res) => {
  const students = await queryOne(
    'select count(*)::int as total from students where class_id = $1',
    [req.params.id]
  );

  if (students.total > 0) {
    throw httpError(409, `This class has ${students.total} student(s). Move or delete them first.`);
  }

  // Teacher assignments and class subjects are removed automatically.
  const removed = await queryOne('delete from classes where id = $1 returning name', [req.params.id]);

  if (!removed) {
    throw httpError(404, 'Class not found.');
  }

  await logActivity(req.user, 'Class deleted', removed.name);

  res.json({ ok: true });
});


export default router;
