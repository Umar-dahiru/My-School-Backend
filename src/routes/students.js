import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { SqlFilter, getPagination, emptyToNull } from '../utils/filters.js';

const router = Router();


// ---------------------------------------------------------------
// Validation
// ---------------------------------------------------------------
const optionalDate = z.preprocess(
  (value) => (value === '' ? null : value),
  z.string().date().nullable().optional()
);

const studentFields = {
  admissionNo: z.string().trim().min(1, 'Required'),
  firstName: z.string().trim().min(1, 'Required'),
  middleName: z.string().trim().default(''),
  lastName: z.string().trim().min(1, 'Required'),
  gender: z.enum(['Male', 'Female']),
  dob: optionalDate,
  guardianName: z.string().trim().default(''),
  guardianPhone: z.string().trim().default(''),
  guardianEmail: z.union([z.string().trim().email(), z.literal('')]).default(''),
  email: z.union([z.string().email(), z.literal('')]).default(''),
  admissionDate: optionalDate,
  status: z.enum(['Active', 'Inactive', 'Graduated', 'Withdrawn']).default('Active'),
};

const studentSchema = z.object({
  ...studentFields,
  classId: z.string().uuid(),
});

// Same fields, but the class is given by name (used for Excel import).
const importRowSchema = z.object({
  ...studentFields,
  className: z.string().trim().min(1, 'Required'),
});


// ---------------------------------------------------------------
// SQL
// ---------------------------------------------------------------
const SELECT_STUDENT = `
  select s.id,
         s.admission_no     as "admissionNo",
         s.first_name       as "firstName",
         s.middle_name      as "middleName",
         s.last_name        as "lastName",
         s.gender,
         s.dob,
         s.class_id         as "classId",
         c.name             as "className",
         c.level,
         s.guardian_name    as "guardianName",
         s.guardian_phone   as "guardianPhone",
         s.guardian_email   as "guardianEmail",
         s.email,
         s.admission_date   as "admissionDate",
         s.status
    from students s
    join classes c on c.id = s.class_id
`;

const INSERT_STUDENT = `
  insert into students (
    admission_no, first_name, middle_name, last_name, gender, dob, class_id,
    guardian_name, guardian_phone, guardian_email, email, admission_date, status
  )
  values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
`;

function studentValues(student) {
  return [
    student.admissionNo,
    student.firstName,
    student.middleName,
    student.lastName,
    student.gender,
    emptyToNull(student.dob),
    student.classId,
    student.guardianName,
    student.guardianPhone,
    student.guardianEmail,
    student.email,
    emptyToNull(student.admissionDate),
    student.status,
  ];
}


// ---------------------------------------------------------------
// Routes
// ---------------------------------------------------------------

// List students. Teachers only see students in their own classes.
router.get('/', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 2000);
  const { q: search, classId, level, status } = req.query;
  const filter = new SqlFilter();

  if (req.user.role === 'teacher') {
    filter.add(
      `s.class_id in (
         select class_id from teacher_assignments
          where teacher_id = ? and status = 'active'
       )`,
      req.user.id
    );
  }

  if (search) {
    filter.add(
      `(s.admission_no ilike ?
        or concat_ws(' ', s.first_name, s.middle_name, s.last_name) ilike ?)`,
      `%${search}%`
    );
  }

  if (classId) filter.add('s.class_id = ?', classId);
  if (level) filter.add('c.level = ?', level);
  if (status) filter.add('s.status = ?', status);

  const count = await queryOne(
    `select count(*)::int as total
       from students s
       join classes c on c.id = s.class_id
       ${filter.where}`,
    filter.params
  );

  const { rows } = await query(
    `${SELECT_STUDENT}
     ${filter.where}
     order by s.last_name, s.first_name
     limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows, total: count.total, page, limit });
});


router.get('/:id', async (req, res) => {
  const student = await queryOne(`${SELECT_STUDENT} where s.id = $1`, [req.params.id]);

  if (!student) {
    throw httpError(404, 'Student not found.');
  }

  if (!(await canViewClass(req.user, student.classId))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  res.json(student);
});


router.post('/', adminOnly, async (req, res) => {
  const student = studentSchema.parse(req.body);

  const created = await queryOne(`${INSERT_STUDENT} returning id`, studentValues(student));

  await logActivity(
    req.user,
    'Student created',
    `${student.firstName} ${student.lastName} (${student.admissionNo})`
  );

  const saved = await queryOne(`${SELECT_STUDENT} where s.id = $1`, [created.id]);

  res.status(201).json(saved);
});


router.put('/:id', adminOnly, async (req, res) => {
  const student = studentSchema.parse(req.body);

  const updated = await queryOne(
    `update students
        set admission_no = $1,  first_name = $2,    middle_name = $3,
            last_name = $4,     gender = $5,        dob = $6,
            class_id = $7,      guardian_name = $8, guardian_phone = $9,
            guardian_email = $10, email = $11,      admission_date = $12,
            status = $13
      where id = $14
      returning id`,
    [...studentValues(student), req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Student not found.');
  }

  await logActivity(req.user, 'Student updated', `${student.firstName} ${student.lastName}`);

  const saved = await queryOne(`${SELECT_STUDENT} where s.id = $1`, [updated.id]);

  res.json(saved);
});


// Deleting a student also deletes their assessments (ON DELETE CASCADE).
router.delete('/:id', adminOnly, async (req, res) => {
  const removed = await queryOne(
    'delete from students where id = $1 returning first_name, last_name',
    [req.params.id]
  );

  if (!removed) {
    throw httpError(404, 'Student not found.');
  }

  await logActivity(req.user, 'Student deleted', `${removed.first_name} ${removed.last_name}`);

  res.json({ ok: true });
});


// Bulk import. The browser reads the Excel file and sends the rows as JSON.
router.post('/import', adminOnly, async (req, res) => {
  const rows = z.array(z.record(z.any())).min(1).max(2000).parse(req.body.rows);

  const classRows = (await query('select id, name from classes')).rows;
  const classIdByName = new Map(classRows.map((c) => [c.name.toLowerCase(), c.id]));

  const existing = (await query('select lower(admission_no) as admission_no from students')).rows;
  const usedNumbers = new Set(existing.map((row) => row.admission_no));

  const accepted = [];
  const rejected = [];

  rows.forEach((raw, index) => {
    const parsed = importRowSchema.safeParse(raw);
    const problems = [];

    if (!parsed.success) {
      parsed.error.issues.forEach((issue) => {
        problems.push(`${issue.path.join('.')}: ${issue.message}`);
      });
    } else {
      const classId = classIdByName.get(parsed.data.className.toLowerCase());

      if (!classId) {
        problems.push(`className: class "${parsed.data.className}" not found`);
      }

      if (usedNumbers.has(parsed.data.admissionNo.toLowerCase())) {
        problems.push('admissionNo: duplicate admission number');
      }

      if (problems.length === 0) {
        usedNumbers.add(parsed.data.admissionNo.toLowerCase());
        accepted.push({ ...parsed.data, classId });
      }
    }

    if (problems.length > 0) {
      // +2 because row 1 of the sheet is the header
      rejected.push({ row: index + 2, admissionNo: raw.admissionNo || '', errors: problems });
    }
  });

  await transaction(async (client) => {
    for (const student of accepted) {
      await client.query(INSERT_STUDENT, studentValues(student));
    }
  });

  await logActivity(
    req.user,
    'Excel import',
    `${accepted.length} imported, ${rejected.length} rejected`
  );

  res.json({ imported: accepted.length, rejected });
});


export default router;
