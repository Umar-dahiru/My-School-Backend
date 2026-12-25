import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query, queryOne, transaction, runWithTenantIdentityLookup } from '../db.js';
import { config } from '../config.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature } from '../utils/featureAccess.js';
import { logActivity } from '../utils/activity.js';
import { SqlFilter, emptyToNull } from '../utils/filters.js';
import { assertNotActivePlatformAdmin } from '../utils/membership.js';
import { resolveInitialTeacherPassword } from '../utils/teacherCredentials.js';
import { normalizePhone } from '../utils/phone.js';

const router = Router();

router.use(adminOnly);

const optionalDate = z.preprocess(
  (value) => (value === '' ? null : value),
  z.string().date().nullable().optional()
);

const teacherSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  phone: z.string().trim().min(1).max(40)
    .superRefine((value, context) => {
      if (!normalizePhone(value)) {
        context.addIssue({ code: 'custom', message: 'Enter a valid Nigerian mobile number.' });
      }
    })
    .transform((value) => normalizePhone(value)),
  gender: z.enum(['Male', 'Female']).optional(),
  qualification: z.string().trim().default(''),
  employmentDate: optionalDate,
  status: z.enum(['active', 'disabled']).default('active'),
});


const TEACHER_COLUMNS = `
  u.id,
  coalesce(stp.display_name, u.name) as name,
  u.email,
  coalesce(stp.phone, u.phone) as phone,
  coalesce(stp.gender, u.gender) as gender,
  coalesce(stp.qualification, u.qualification) as qualification,
  coalesce(stp.employment_date, u.employment_date) as "employmentDate",
  case when u.status = 'active' then sm.status else 'disabled' end as status,
  sm.id as "membershipId",
  sm.profile_photo_path is not null as "hasProfilePhoto"
`;

const TEACHER_JOIN = `
  from school_memberships sm
  join users u on u.id = sm.user_id
  left join school_teacher_profiles stp
    on stp.school_id = sm.school_id and stp.user_id = sm.user_id
`;

async function getTeacher(schoolId, userId) {
  return queryOne(
    `select ${TEACHER_COLUMNS}
       ${TEACHER_JOIN}
      where sm.school_id = $1 and sm.user_id = $2 and sm.role = 'teacher'`,
    [schoolId, userId]
  );
}

router.get('/', async (req, res) => {
  const filter = new SqlFilter();
  filter.add("sm.school_id = ? and sm.role = 'teacher'", req.user.schoolId);

  if (req.query.q) {
    filter.add('(coalesce(stp.display_name, u.name) ilike ? or u.email ilike ?)', `%${req.query.q}%`, `%${req.query.q}%`);
  }

  if (req.query.status) {
    filter.add("(case when u.status = 'active' then sm.status else 'disabled' end) = ?", req.query.status);
  }

  const { rows } = await query(
    `select ${TEACHER_COLUMNS},
            coalesce(array_agg(distinct c.name) filter (where c.name is not null), '{}') as classes,
            coalesce(array_agg(distinct s.name) filter (where s.name is not null), '{}') as subjects
       ${TEACHER_JOIN}
       left join teacher_assignments ta
         on ta.school_id = sm.school_id and ta.teacher_id = u.id
       left join classes c on c.school_id = ta.school_id and c.id = ta.class_id
       left join subjects s on s.school_id = ta.school_id and s.id = ta.subject_id
       ${filter.where}
      group by u.id, sm.id, sm.profile_photo_path, stp.school_id, stp.user_id
      order by coalesce(stp.display_name, u.name)`,
    filter.params
  );

  res.json({ data: rows });
});

router.get('/:id', async (req, res) => {
  const teacher = await getTeacher(req.user.schoolId, req.params.id);
  if (!teacher) throw httpError(404, 'Teacher not found in this school.');

  const { rows: assignments } = await query(
    `select ta.id,
            ta.class_id       as "classId",
            c.name            as "className",
            ta.subject_id     as "subjectId",
            s.name            as "subjectName",
            ta.academic_year  as "academicYear",
            ta.status
       from teacher_assignments ta
       join classes c on c.school_id = ta.school_id and c.id = ta.class_id
       join subjects s on s.school_id = ta.school_id and s.id = ta.subject_id
      where ta.school_id = $1 and ta.teacher_id = $2
      order by c.name, s.name`,
    [req.user.schoolId, teacher.id]
  );

  const assessments = await queryOne(
    `select count(*)::int as submitted, max(updated_at) as "lastSubmission"
       from assessments
      where school_id = $1 and teacher_id = $2`,
    [req.user.schoolId, teacher.id]
  );

  res.json({ ...teacher, assignments, assessments });
});

// A global identity may belong to several schools. Only the membership and
// employment profile created here belong to the currently authenticated school.
router.post('/', requireFeature('teacher_management'), async (req, res) => {
  const { password, ...profile } = req.body;
  const teacher = teacherSchema.parse(profile);
  const saved = await runWithTenantIdentityLookup(req.user.schoolId, () => transaction(async (client) => {
    let user = (await client.query(
      `select id, name, email, phone, status
         from users
        where lower(email) = lower($1)
        limit 1
        for update`,
      [teacher.email]
    )).rows[0];

    if (user && user.status !== 'active') {
      throw httpError(409, 'This global user account is disabled. It must be reactivated through the account-level process before adding a school membership.');
    }

    if (!user) {
      const plainPassword = resolveInitialTeacherPassword(password, {
        isProduction: config.isProduction,
        developmentDefault: config.defaultTeacherPassword,
      });
      const passwordHash = await bcrypt.hash(plainPassword, 10);
      user = (await client.query(
        `insert into users (role, name, email, password_hash, phone, status)
         values ('teacher', $1, $2, $3, $4, 'active')
         returning id, name, email, phone, status`,
        [teacher.name, teacher.email, passwordHash, teacher.phone]
      )).rows[0];
    } else if (!user.phone) {
      const updated = await client.query(
        "update users set phone = $1 where id = $2 and (phone is null or phone = '') returning phone",
        [teacher.phone, user.id]
      );
      if (updated.rows[0]) user.phone = updated.rows[0].phone;
    }

    await assertNotActivePlatformAdmin(client, user.id);

    const existing = await client.query(
      'select id from school_memberships where school_id = $1 and user_id = $2',
      [req.user.schoolId, user.id]
    );
    if (existing.rowCount) throw httpError(409, 'This user already has a membership in your school.');

    await client.query(
      `insert into school_memberships (school_id, user_id, role, status)
       values ($1, $2, 'teacher', $3)`,
      [req.user.schoolId, user.id, teacher.status]
    );

    await client.query(
      `insert into school_teacher_profiles
         (school_id, user_id, display_name, phone, gender, qualification, employment_date)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        req.user.schoolId,
        user.id,
        teacher.name,
        teacher.phone,
        teacher.gender || null,
        teacher.qualification,
        emptyToNull(teacher.employmentDate),
      ]
    );

    await logActivity(req.user, 'Teacher added to school', `${teacher.name} (${teacher.email})`, client);
    return user.id;
  }));

  res.status(201).json(await getTeacher(req.user.schoolId, saved));
});

router.put('/:id', async (req, res) => {
  const teacher = teacherSchema.parse(req.body);

  const saved = await transaction(async (client) => {
    const existing = (await client.query(
      `select u.email
         from school_memberships sm
         join users u on u.id = sm.user_id
        where sm.school_id = $1 and sm.user_id = $2 and sm.role = 'teacher'
        for update of sm`,
      [req.user.schoolId, req.params.id]
    )).rows[0];

    if (!existing) throw httpError(404, 'Teacher not found in this school.');
    if (existing.email.toLowerCase() !== teacher.email) {
      throw httpError(409, 'Email is a global sign-in identity and cannot be changed from one school profile.');
    }

    await client.query(
      "update users set phone = $1 where id = $2 and (phone is null or phone = '')",
      [teacher.phone, req.params.id]
    );

    await client.query(
      `insert into school_teacher_profiles
         (school_id, user_id, display_name, phone, gender, qualification, employment_date)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (school_id, user_id) do update set
         display_name = excluded.display_name,
         phone = excluded.phone,
         gender = excluded.gender,
         qualification = excluded.qualification,
         employment_date = excluded.employment_date,
         updated_at = now()`,
      [
        req.user.schoolId,
        req.params.id,
        teacher.name,
        teacher.phone,
        teacher.gender || null,
        teacher.qualification,
        emptyToNull(teacher.employmentDate),
      ]
    );

    await client.query(
      `update school_memberships
          set status = $1, updated_at = now()
        where school_id = $2 and user_id = $3 and role = 'teacher'`,
      [teacher.status, req.user.schoolId, req.params.id]
    );

    await logActivity(req.user, 'Teacher school profile updated', teacher.name, client);
    return true;
  });

  res.json(await getTeacher(req.user.schoolId, req.params.id));
});

router.patch('/:id/status', async (req, res) => {
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).parse(req.body);
  const updated = await queryOne(
    `update school_memberships
        set status = $1, updated_at = now()
      where school_id = $2 and user_id = $3 and role = 'teacher'
      returning user_id`,
    [status, req.user.schoolId, req.params.id]
  );
  if (!updated) throw httpError(404, 'Teacher not found in this school.');

  const teacher = await getTeacher(req.user.schoolId, req.params.id);
  await logActivity(req.user, `Teacher membership ${status === 'active' ? 'enabled' : 'disabled'}`, teacher.name);
  res.json({ ok: true });
});

// Passwords belong to the global identity, not an individual school membership.
router.post('/:id/reset-password', async (req, res) => {
  throw httpError(409, 'A school administrator cannot reset a global password shared across school memberships. Use the account-level password recovery process.');
});

// Removing a teacher removes only this school's membership and employment profile.
// The global identity and its memberships in other schools are preserved.
router.delete('/:id', async (req, res) => {
  const teacher = await getTeacher(req.user.schoolId, req.params.id);
  if (!teacher) throw httpError(404, 'Teacher not found in this school.');

  await transaction(async (client) => {
    await client.query(
      'update classes set class_teacher_id = null where school_id = $1 and class_teacher_id = $2',
      [req.user.schoolId, req.params.id]
    );
    await client.query(
      'delete from school_teacher_profiles where school_id = $1 and user_id = $2',
      [req.user.schoolId, req.params.id]
    );
    await client.query(
      `delete from school_memberships
        where school_id = $1 and user_id = $2 and role = 'teacher'`,
      [req.user.schoolId, req.params.id]
    );
    await logActivity(req.user, 'Teacher removed from school', teacher.name, client);
  });

  res.json({ ok: true });
});

export default router;
