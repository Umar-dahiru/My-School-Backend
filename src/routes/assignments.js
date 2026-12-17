import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { SqlFilter } from '../utils/filters.js';

const router = Router();


const SELECT_ASSIGNMENT = `
  select ta.id,
         ta.teacher_id     as "teacherId",
         coalesce(stp.display_name, u.name) as "teacherName",
         ta.class_id       as "classId",
         c.name            as "className",
         ta.subject_id     as "subjectId",
         s.name            as "subjectName",
         ta.academic_year  as "academicYear",
         ta.status
    from teacher_assignments ta
    join users u on u.id = ta.teacher_id
    left join school_teacher_profiles stp on stp.school_id = ta.school_id and stp.user_id = ta.teacher_id
    join classes c on c.id = ta.class_id and c.school_id = ta.school_id
    join subjects s on s.id = ta.subject_id and s.school_id = ta.school_id
`;

const createSchema = z.object({
  teacherId: z.string().uuid(),
  classIds: z.array(z.string().uuid()).min(1, 'Choose at least one class'),
  subjectIds: z.array(z.string().uuid()).min(1, 'Choose at least one subject'),
  academicYear: z.string().min(4).optional(),
});

const updateSchema = z.object({
  status: z.enum(['active', 'inactive']).optional(),
  teacherId: z.string().uuid().optional(),
});


// A teacher's own assignments.
router.get('/mine', async (req, res) => {
  const { rows } = await query(
    `${SELECT_ASSIGNMENT}
      where ta.school_id = $1 and ta.teacher_id = $2 and ta.status = 'active'
      order by c.name, s.name`,
    [req.user.schoolId, req.user.id]
  );

  res.json({ data: rows });
});


router.get('/', adminOnly, async (req, res) => {
  const filter = new SqlFilter();
  filter.add('ta.school_id = ?', req.user.schoolId);
  const { teacherId, classId, subjectId, year } = req.query;

  if (teacherId) filter.add('ta.teacher_id = ?', teacherId);
  if (classId) filter.add('ta.class_id = ?', classId);
  if (subjectId) filter.add('ta.subject_id = ?', subjectId);
  if (year) filter.add('ta.academic_year = ?', year);

  const { rows } = await query(
    `${SELECT_ASSIGNMENT} ${filter.where} order by coalesce(stp.display_name, u.name), c.name, s.name`,
    filter.params
  );

  res.json({ data: rows });
});


// Give one teacher many classes x many subjects at once.
router.post('/', adminOnly, async (req, res) => {
  const input = createSchema.parse(req.body);

  const teacher = await queryOne(
    `select u.name, u.status from users u
       join school_memberships sm on sm.user_id = u.id
      where u.id = $1 and sm.school_id = $2 and sm.role = 'teacher' and sm.status = 'active'`,
    [input.teacherId, req.user.schoolId]
  );

  if (!teacher) {
    throw httpError(404, 'Teacher not found.');
  }

  if (teacher.status !== 'active') {
    throw httpError(409, 'Disabled teachers cannot receive new assignments.');
  }

  const settings = await queryOne('select academic_year from settings where school_id = $1', [req.user.schoolId]);
  const year = input.academicYear || settings.academic_year;

  const result = await transaction(async (client) => {
    const classes = (
      await client.query('select id, level from classes where school_id = $1 and id = any($2)', [req.user.schoolId, input.classIds])
    ).rows;

    const subjects = (
      await client.query('select id, levels from subjects where school_id = $1 and id = any($2)', [req.user.schoolId, input.subjectIds])
    ).rows;

    if (classes.length !== new Set(input.classIds).size) {
      throw httpError(404, 'One or more classes do not exist.');
    }

    if (subjects.length !== new Set(input.subjectIds).size) {
      throw httpError(404, 'One or more subjects do not exist.');
    }

    let added = 0;
    let skipped = 0;

    for (const classRow of classes) {
      for (const subject of subjects) {
        // The subject must be taught at this class level.
        if (!subject.levels.includes(classRow.level)) {
          skipped += 1;
          continue;
        }

        const insert = await client.query(
          `insert into teacher_assignments (school_id, teacher_id, class_id, subject_id, academic_year)
           values ($1, $2, $3, $4, $5)
           on conflict do nothing`,
          [req.user.schoolId, input.teacherId, classRow.id, subject.id, year]
        );

        if (insert.rowCount > 0) {
          added += 1;
        } else {
          skipped += 1; // already assigned
        }
      }
    }

    return { added, skipped };
  });

  await logActivity(req.user, 'Teacher assigned', `${teacher.name}: ${result.added} assignment(s)`);

  res.status(201).json(result);
});


router.patch('/:id', adminOnly, async (req, res) => {
  const changes = updateSchema.parse(req.body);

  if (changes.teacherId) {
    const teacher = await queryOne(
      `select u.status from users u
         join school_memberships sm on sm.user_id = u.id
        where u.id = $1 and sm.school_id = $2 and sm.role = 'teacher' and sm.status = 'active'`,
      [changes.teacherId, req.user.schoolId]
    );

    if (!teacher) throw httpError(404, 'Teacher not found.');
    if (teacher.status !== 'active') {
      throw httpError(409, 'Disabled teachers cannot receive new assignments.');
    }
  }

  const updated = await queryOne(
    `update teacher_assignments
        set status = coalesce($1, status),
            teacher_id = coalesce($2, teacher_id)
      where school_id = $3 and id = $4
      returning id`,
    [changes.status ?? null, changes.teacherId ?? null, req.user.schoolId, req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Assignment not found.');
  }

  await logActivity(req.user, 'Assignment updated', updated.id);

  res.json(await queryOne(`${SELECT_ASSIGNMENT} where ta.school_id = $1 and ta.id = $2`, [req.user.schoolId, updated.id]));
});


router.delete('/:id', adminOnly, async (req, res) => {
  const removed = await queryOne(
    'delete from teacher_assignments where school_id = $1 and id = $2 returning id',
    [req.user.schoolId, req.params.id]
  );

  if (!removed) {
    throw httpError(404, 'Assignment not found.');
  }

  await logActivity(req.user, 'Assignment removed', removed.id);

  res.json({ ok: true });
});


export default router;
