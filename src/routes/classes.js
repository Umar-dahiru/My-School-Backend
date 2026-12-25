import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly, requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { electivesEnabledForLevel } from '../utils/educationSettings.js';
import { SqlFilter } from '../utils/filters.js';

const router = Router();
router.use(requireRole('admin', 'teacher'));


const classSchema = z.object({
  name: z.string().trim().min(1),
  level: z.string().trim().min(1).max(60),
  classTeacherId: z.preprocess(
    (value) => (value === '' ? null : value),
    z.string().uuid().nullable().optional()
  ),
  status: z.enum(['active', 'inactive']).default('active'),
});

async function validateClassSection(level, schoolId) {
  const section = await queryOne(
    "select 1 from school_sections where school_id = $1 and name = $2 and status = 'active'",
    [schoolId, level]
  );
  if (!section) throw httpError(400, 'Choose an active section configured in Class management.');
}

async function validateClassTeacher(teacherId, schoolId) {
  if (!teacherId) return;
  const teacher = await queryOne(
    `select 1
       from school_memberships
      where school_id = $1 and user_id = $2
        and role = 'teacher' and status = 'active'`,
    [schoolId, teacherId]
  );
  if (!teacher) throw httpError(400, 'The selected class teacher is not an active teacher in this school.');
}


const SELECT_CLASS = `
  select c.id,
         c.name,
         c.level,
         c.class_teacher_id  as "classTeacherId",
         coalesce(stp.display_name, u.name) as "classTeacherName",
         c.status,
         (select count(*)::int from students s where s.school_id = c.school_id and s.class_id = c.id) as "studentCount"
    from classes c
    left join users u on u.id = c.class_teacher_id
    left join school_teacher_profiles stp on stp.school_id = c.school_id and stp.user_id = c.class_teacher_id
`;


router.get('/', async (req, res) => {
  const filter = new SqlFilter();
  filter.add('c.school_id = ?', req.user.schoolId);

  if (req.user.role === 'teacher') {
    filter.add(
      `c.id in (
         select class_id from teacher_assignments
          where school_id = ? and teacher_id = ? and status = 'active'
       )`,
      req.user.schoolId,
      req.user.id
    );
  }

  if (req.query.q) filter.add('c.name ilike ?', `%${req.query.q}%`);
  if (req.query.level) filter.add('c.level = ?', req.query.level);

  const { rows } = await query(
    `${SELECT_CLASS}
     ${filter.where}
     order by coalesce((select ss.sort_order from school_sections ss where ss.school_id = c.school_id and ss.name = c.level), 9999), c.name`,
    filter.params
  );

  res.json({ data: rows });
});


router.get('/:id', async (req, res) => {
  const classRow = await queryOne(`${SELECT_CLASS} where c.school_id = $1 and c.id = $2`, [req.user.schoolId, req.params.id]);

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
      where school_id = $1 and class_id = $2
      order by full_name`,
    [req.user.schoolId, classRow.id]
  );

  const { rows: teachers } = await query(
    `select ta.teacher_id as "teacherId",
            u.name        as "teacherName",
            s.id          as "subjectId",
            s.name        as "subjectName"
       from teacher_assignments ta
       join users u on u.id = ta.teacher_id
       join subjects s on s.id = ta.subject_id
      where ta.school_id = $1 and ta.class_id = $2 and ta.status = 'active'
      order by s.name`,
    [req.user.schoolId, classRow.id]
  );

  const { rows: subjects } = await query(
    `select s.id, s.name, s.code, cs.subject_type as type
       from class_subjects cs
       join subjects s on s.id = cs.subject_id
      where cs.school_id = $1 and cs.class_id = $2
      order by s.name`,
    [req.user.schoolId, classRow.id]
  );

  const electivesEnabled = await electivesEnabledForLevel(classRow.level);
  res.json({ ...classRow, students, teachers, subjects, electivesEnabled });
});


router.post('/', adminOnly, async (req, res) => {
  const input = classSchema.parse(req.body);
  await validateClassSection(input.level, req.user.schoolId);
  await validateClassTeacher(input.classTeacherId, req.user.schoolId);

  const created = await queryOne(
    `insert into classes (school_id, name, level, class_teacher_id, status)
     values ($1, $2, $3, $4, $5)
     returning id`,
    [req.user.schoolId, input.name, input.level, input.classTeacherId || null, input.status]
  );

  await logActivity(req.user, 'Class created', input.name);

  res.status(201).json(await queryOne(`${SELECT_CLASS} where c.school_id = $1 and c.id = $2`, [req.user.schoolId, created.id]));
});


router.put('/:id', adminOnly, async (req, res) => {
  const input = classSchema.parse(req.body);
  await validateClassTeacher(input.classTeacherId, req.user.schoolId);

  const electiveAssignments = await queryOne(
    `select count(*)::int as total from class_subjects
      where school_id = $1 and class_id = $2 and subject_type = 'elective'`,
    [req.user.schoolId, req.params.id]
  );
  if (electiveAssignments?.total > 0 && !(await electivesEnabledForLevel(input.level))) {
    throw httpError(409, `This class has elective subjects but the ${input.level} section does not allow electives in School settings. Change those subjects to General first.`);
  }

  const updated = await queryOne(
    `update classes
        set name = $1, level = $2, class_teacher_id = $3, status = $4
      where school_id = $5 and id = $6
      returning id`,
    [input.name, input.level, input.classTeacherId || null, input.status, req.user.schoolId, req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Class not found.');
  }

  await logActivity(req.user, 'Class updated', input.name);

  res.json(await queryOne(`${SELECT_CLASS} where c.school_id = $1 and c.id = $2`, [req.user.schoolId, updated.id]));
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

  const classRow = await queryOne('select name, level from classes where school_id = $1 and id = $2', [req.user.schoolId, req.params.id]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const electiveCount = subjects.filter((subject) => subject.type === 'elective').length;
  if (electiveCount > 0 && !(await electivesEnabledForLevel(classRow.level))) {
    throw httpError(400, `Elective courses are disabled for the ${classRow.level} section in School settings.`);
  }
  if (subjects.length && electiveCount === subjects.length) {
    throw httpError(400, 'A class must have at least one general subject.');
  }
  if (ids.length) {
    const valid = await queryOne("select count(*)::int as total from subjects where school_id = $1 and id = any($2::uuid[]) and status = 'active' and $3 = any(levels)", [req.user.schoolId, ids, classRow.level]);
    if (valid.total !== ids.length) throw httpError(400, 'Some selected subjects are inactive or not available for this class level.');
  }

  await transaction(async (client) => {
    await client.query('delete from class_subjects where school_id = $1 and class_id = $2', [req.user.schoolId, req.params.id]);
    for (const subject of subjects) {
      await client.query('insert into class_subjects (school_id, class_id, subject_id, subject_type) values ($1, $2, $3, $4)', [req.user.schoolId, req.params.id, subject.subjectId, subject.type]);
    }
  });

  await logActivity(req.user, 'Class subjects updated', `${classRow.name}: ${subjects.length} subject(s), ${electiveCount} elective(s)`);
  res.json({ ok: true });
});

// Subjects offered by a class, grouped by type. Used during student registration.
router.get('/:id/subjects', async (req, res) => {
  const classRow = await queryOne('select id, level from classes where school_id = $1 and id = $2', [req.user.schoolId, req.params.id]);
  if (!classRow) throw httpError(404, 'Class not found.');
  if (!(await canViewClass(req.user, req.params.id))) throw httpError(403, 'This is not one of your classes.');
  const { rows } = await query(
    `select s.id, s.name, s.code, cs.subject_type as type
       from class_subjects cs join subjects s on s.id = cs.subject_id
      where cs.school_id = $1 and cs.class_id = $2 and s.school_id = $1 and s.status = 'active'
      order by case cs.subject_type when 'general' then 0 else 1 end, s.name`,
    [req.user.schoolId, req.params.id]
  );
  const electivesEnabled = await electivesEnabledForLevel(classRow.level);
  const availableElectives = electivesEnabled ? rows.filter((subject) => subject.type === 'elective') : [];
  res.json({
    data: rows,
    general: rows.filter((subject) => subject.type === 'general'),
    electives: availableElectives,
    electivesEnabled,
  });
});


router.delete('/:id', adminOnly, async (req, res) => {
  const students = await queryOne(
    'select count(*)::int as total from students where school_id = $1 and class_id = $2',
    [req.user.schoolId, req.params.id]
  );

  if (students.total > 0) {
    throw httpError(409, `This class has ${students.total} student(s). Move or delete them first.`);
  }

  // Teacher assignments and class subjects are removed automatically.
  const removed = await queryOne('delete from classes where school_id = $1 and id = $2 returning name', [req.user.schoolId, req.params.id]);

  if (!removed) {
    throw httpError(404, 'Class not found.');
  }

  await logActivity(req.user, 'Class deleted', removed.name);

  res.json({ ok: true });
});


export default router;
