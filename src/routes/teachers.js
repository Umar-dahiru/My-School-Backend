import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query, queryOne } from '../db.js';
import { config } from '../config.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { SqlFilter, emptyToNull } from '../utils/filters.js';
import { resolveTeacherInitialPassword } from '../utils/security.js';

const router = Router();

router.use(adminOnly);


const optionalDate = z.preprocess(
  (value) => (value === '' ? null : value),
  z.string().date().nullable().optional()
);

const teacherSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  phone: z.string().trim().min(1),
  gender: z.enum(['Male', 'Female']).optional(),
  qualification: z.string().trim().default(''),
  employmentDate: optionalDate,
  status: z.enum(['active', 'disabled']).default('active'),
});

const passwordSchema = z.string().min(8, 'Use at least 8 characters');

const TEACHER_COLUMNS = `
  u.id,
  u.name,
  u.email,
  u.phone,
  u.gender,
  u.qualification,
  u.employment_date as "employmentDate",
  u.status
`;


router.get('/', async (req, res) => {
  const filter = new SqlFilter();

  filter.add('u.role = ?', 'teacher');

  if (req.query.q) {
    filter.add('(u.name ilike ? or u.email ilike ?)', `%${req.query.q}%`);
  }

  if (req.query.status) {
    filter.add('u.status = ?', req.query.status);
  }

  const { rows } = await query(
    `select ${TEACHER_COLUMNS},
            coalesce(array_agg(distinct c.name) filter (where c.name is not null), '{}') as classes,
            coalesce(array_agg(distinct s.name) filter (where s.name is not null), '{}') as subjects
       from users u
       left join teacher_assignments ta on ta.teacher_id = u.id
       left join classes c on c.id = ta.class_id
       left join subjects s on s.id = ta.subject_id
       ${filter.where}
      group by u.id
      order by u.name`,
    filter.params
  );

  res.json({ data: rows });
});


router.get('/:id', async (req, res) => {
  const teacher = await queryOne(
    `select ${TEACHER_COLUMNS} from users u where u.id = $1 and u.role = 'teacher'`,
    [req.params.id]
  );

  if (!teacher) {
    throw httpError(404, 'Teacher not found.');
  }

  const { rows: assignments } = await query(
    `select ta.id,
            ta.class_id       as "classId",
            c.name            as "className",
            ta.subject_id     as "subjectId",
            s.name            as "subjectName",
            ta.academic_year  as "academicYear",
            ta.status
       from teacher_assignments ta
       join classes c on c.id = ta.class_id
       join subjects s on s.id = ta.subject_id
      where ta.teacher_id = $1
      order by c.name, s.name`,
    [teacher.id]
  );

  const assessments = await queryOne(
    `select count(*)::int as submitted, max(updated_at) as "lastSubmission"
       from assessments
      where teacher_id = $1`,
    [teacher.id]
  );

  res.json({ ...teacher, assignments, assessments });
});


// Creates the teacher AND their login account in one step.
router.post('/', async (req, res) => {
  const { password, ...profile } = req.body;

  const teacher = teacherSchema.parse(profile);
  const plainPassword = resolveTeacherInitialPassword(password, config.defaultTeacherPassword);
  if (!plainPassword) {
    throw httpError(400, 'Provide an initial password (at least 8 characters), or configure DEFAULT_TEACHER_PASSWORD with a private random secret of at least 16 characters.');
  }
  const validatedPassword = passwordSchema.parse(plainPassword);
  const passwordHash = await bcrypt.hash(validatedPassword, 10);

  const created = await queryOne(
    `insert into users (role, name, email, password_hash, phone, gender,
                        qualification, employment_date, status)
     values ('teacher', $1, $2, $3, $4, $5, $6, $7, $8)
     returning id`,
    [
      teacher.name,
      teacher.email,
      passwordHash,
      teacher.phone,
      teacher.gender || null,
      teacher.qualification,
      emptyToNull(teacher.employmentDate),
      teacher.status,
    ]
  );

  await logActivity(req.user, 'Teacher created', teacher.name);

  const saved = await queryOne(`select ${TEACHER_COLUMNS} from users u where u.id = $1`, [created.id]);

  res.status(201).json(saved);
});


router.put('/:id', async (req, res) => {
  const teacher = teacherSchema.parse(req.body);

  const updated = await queryOne(
    `update users
        set name = $1, email = $2, phone = $3, gender = $4,
            qualification = $5, employment_date = $6, status = $7
      where id = $8 and role = 'teacher'
      returning id`,
    [
      teacher.name,
      teacher.email,
      teacher.phone,
      teacher.gender || null,
      teacher.qualification,
      emptyToNull(teacher.employmentDate),
      teacher.status,
      req.params.id,
    ]
  );

  if (!updated) {
    throw httpError(404, 'Teacher not found.');
  }

  await logActivity(req.user, 'Teacher updated', teacher.name);

  const saved = await queryOne(`select ${TEACHER_COLUMNS} from users u where u.id = $1`, [updated.id]);

  res.json(saved);
});


router.patch('/:id/status', async (req, res) => {
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).parse(req.body);

  const teacher = await queryOne(
    `update users set status = $1 where id = $2 and role = 'teacher' returning name`,
    [status, req.params.id]
  );

  if (!teacher) {
    throw httpError(404, 'Teacher not found.');
  }

  await logActivity(req.user, `Teacher ${status === 'active' ? 'enabled' : 'disabled'}`, teacher.name);

  res.json({ ok: true });
});


router.post('/:id/reset-password', async (req, res) => {
  const { password } = z.object({ password: passwordSchema }).parse(req.body);
  const passwordHash = await bcrypt.hash(password, 10);

  const teacher = await queryOne(
    `update users set password_hash = $1 where id = $2 and role = 'teacher' returning name`,
    [passwordHash, req.params.id]
  );

  if (!teacher) {
    throw httpError(404, 'Teacher not found.');
  }

  await logActivity(req.user, 'Teacher password reset', teacher.name);

  res.json({ ok: true });
});


// Assignments are removed automatically. Past scores are kept
// (their teacher becomes empty). The class teacher field is cleared.
router.delete('/:id', async (req, res) => {
  const teacher = await queryOne(
    `delete from users where id = $1 and role = 'teacher' returning name`,
    [req.params.id]
  );

  if (!teacher) {
    throw httpError(404, 'Teacher not found.');
  }

  await logActivity(req.user, 'Teacher deleted', teacher.name);

  res.json({ ok: true });
});


export default router;
