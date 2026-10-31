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
            full_name as name,
            gender,
            status
       from students
      where class_id = $1
      order by full_name`,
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
    `select s.id, s.name, s.code, cs.subject_type as type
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
  const input = z.object({
    subjects: z.array(z.object({ subjectId: z.string().uuid(), type: z.enum(['general', 'elective']) })).optional(),
    // Backwards-compatible payload used by older frontend builds.
    subjectIds: z.array(z.string().uuid()).optional(),
  }).parse(req.body);
  const subjects = input.subjects || (input.subjectIds || []).map((subjectId) => ({ subjectId, type: 'general' }));
  const ids = subjects.map((subject) => subject.subjectId);
  if (new Set(ids).size !== ids.length) throw httpError(400, 'A subject can only be selected once.');

  const classRow = await queryOne('select name, level from classes where id = $1', [req.params.id]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const electiveCount = subjects.filter((subject) => subject.type === 'elective').length;
  if (subjects.length && electiveCount === subjects.length) {
    throw httpError(400, 'A class must have at least one general subject.');
  }
  if (ids.length) {
    const valid = await queryOne("select count(*)::int as total from subjects where id = any($1::uuid[]) and status = 'active' and $2 = any(levels)", [ids, classRow.level]);
    if (valid.total !== ids.length) throw httpError(400, 'Some selected subjects are inactive or not available for this class level.');
  }

  await transaction(async (client) => {
    await client.query('delete from class_subjects where class_id = $1', [req.params.id]);
    for (const subject of subjects) {
      await client.query('insert into class_subjects (class_id, subject_id, subject_type) values ($1, $2, $3)', [req.params.id, subject.subjectId, subject.type]);
    }
  });

  await logActivity(req.user, 'Class subjects updated', `${classRow.name}: ${subjects.length} subject(s), ${electiveCount} elective(s)`);
  res.json({ ok: true });
});

// Subjects offered by a class, grouped by type. Used during student registration.
router.get('/:id/subjects', async (req, res) => {
  const classRow = await queryOne('select id, level from classes where id = $1', [req.params.id]);
  if (!classRow) throw httpError(404, 'Class not found.');
  if (!(await canViewClass(req.user, req.params.id))) throw httpError(403, 'This is not one of your classes.');
  const { rows } = await query(
    `select s.id, s.name, s.code, cs.subject_type as type
       from class_subjects cs join subjects s on s.id = cs.subject_id
      where cs.class_id = $1 and s.status = 'active'
      order by case cs.subject_type when 'general' then 0 else 1 end, s.name`,
    [req.params.id]
  );
  res.json({ data: rows, general: rows.filter((subject) => subject.type === 'general'), electives: rows.filter((subject) => subject.type === 'elective') });
});


router.delete('/:id', adminOnly, async (req, res) => {
  const removed = await transaction(async (client) => {
    const result = await client.query(
      'select id, name from classes where id = $1 for update',
      [req.params.id]
    );
    const schoolClass = result.rows[0];

    if (!schoolClass) {
      throw httpError(404, 'Class not found.');
    }

    const linked = await client.query(
      `select
         exists(select 1 from students where class_id = $1) as has_students,
         exists(select 1 from assessments where class_id = $1) as has_assessments,
         exists(select 1 from assessment_sheets where class_id = $1) as has_sheets,
         exists(select 1 from attendance where class_id = $1) as has_attendance,
         exists(select 1 from student_class_history where class_id = $1) as has_history,
         exists(select 1 from attendance_edit_requests where class_id = $1) as has_attendance_edit_requests,
         exists(select 1 from exam_papers where class_id = $1) as has_exam_papers,
         exists(select 1 from student_report_evaluations where class_id = $1) as has_report_evaluations,
         exists(select 1 from result_corrections where class_id = $1) as has_corrections`,
      [schoolClass.id]
    );

    if (Object.values(linked.rows[0]).some(Boolean)) {
      throw httpError(
        409,
        'This class has academic or attendance history and cannot be permanently deleted. Mark the class inactive instead.'
      );
    }

    await client.query('delete from classes where id = $1', [schoolClass.id]);
    return schoolClass;
  });

  await logActivity(req.user, 'Class deleted', removed.name);
  res.json({ ok: true });
});


export default router;
