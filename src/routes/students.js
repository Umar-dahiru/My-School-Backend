import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature } from '../utils/featureAccess.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { SqlFilter, getPagination, emptyToNull } from '../utils/filters.js';
import { electivesEnabledForLevel, getEducationLevelSettings } from '../utils/educationSettings.js';

const router = Router();


// ---------------------------------------------------------------
// Validation
//
// Admission numbers have two parts: the prefix the admin sets in Settings
// (for example "2026/2027/") and the number typed when adding a student
// (for example "0001"). Together: 2026/2027/0001. Each admission number can
// only be used once.
// ---------------------------------------------------------------
const optionalDate = z.preprocess(
  (value) => (value === '' ? null : value),
  z.string().date().nullable().optional()
);

const studentFields = {
  name: z.string().trim().min(2, 'Enter the student\'s full name'),
  gender: z.enum(['Male', 'Female']),
  dob: optionalDate,
  guardianName: z.string().trim().default(''),
  guardianPhone: z.string().trim().default(''),
  guardianEmail: z.union([z.string().trim().email(), z.literal('')]).default(''),
  admissionDate: optionalDate,
  status: z.enum(['Active', 'Inactive', 'Graduated', 'Withdrawn']).default('Active'),
  electiveSubjectId: z.preprocess((value) => value === '' ? null : value, z.string().uuid().nullable().optional()),
};

// Adding a student: only the number part is typed.
const createSchema = z.object({
  ...studentFields,
  admissionNumber: z
    .string()
    .trim()
    .min(1, 'Enter the admission number')
    .regex(/^[A-Za-z0-9/-]+$/, 'Use letters, numbers, dashes or / only (the prefix is added for you)'),
  classId: z.string().uuid(),
});

// Editing a student: the full admission number can be corrected.
const updateSchema = z.object({
  ...studentFields,
  admissionNo: z.string().trim().min(1, 'Enter the admission number'),
  classId: z.string().uuid(),
});

// Excel import: the number alone (0001) or the full number (2026/2027/0001).
const importRowSchema = z.object({
  ...studentFields,
  admissionNo: z.string().trim().min(1, 'Required'),
  className: z.string().trim().min(1, 'Required'),
  electiveSubjectCode: z.string().trim().default(''),
});


// ---------------------------------------------------------------
// SQL
// ---------------------------------------------------------------
const SELECT_STUDENT = `
  select s.id,
         s.admission_no     as "admissionNo",
         s.full_name        as name,
         s.gender,
         s.dob,
         s.class_id         as "classId",
         s.elective_subject_id as "electiveSubjectId",
         es.name             as "electiveSubjectName",
         c.name             as "className",
         c.level,
         s.guardian_name    as "guardianName",
         s.guardian_phone   as "guardianPhone",
         s.guardian_email   as "guardianEmail",
         s.admission_date   as "admissionDate",
         s.status
    from students s
    join classes c on c.id = s.class_id and c.school_id = s.school_id
    left join subjects es on es.id = s.elective_subject_id and es.school_id = s.school_id
`;

const INSERT_STUDENT = `
  insert into students (
    school_id, admission_no, full_name, gender, dob, class_id, elective_subject_id,
    guardian_name, guardian_phone, guardian_email, admission_date, status
  )
  values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
`;

function studentValues(student, admissionNo, schoolId) {
  return [
    schoolId,
    admissionNo,
    student.name,
    student.gender,
    emptyToNull(student.dob),
    student.classId,
    student.electiveSubjectId || null,
    student.guardianName,
    student.guardianPhone,
    student.guardianEmail,
    emptyToNull(student.admissionDate),
    student.status,
  ];
}


async function validateElective(classId, electiveSubjectId, schoolId) {
  const classRow = await queryOne('select level from classes where school_id = $1 and id = $2', [schoolId, classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  const enabled = await electivesEnabledForLevel(classRow.level);
  if (!enabled) {
    if (electiveSubjectId) {
      throw httpError(400, `Elective courses are disabled for the ${classRow.level} section in School settings.`);
    }
    return null;
  }

  const { rows: electives } = await query(
    `select cs.subject_id as id
       from class_subjects cs join subjects s on s.id = cs.subject_id
      where cs.school_id = $1 and cs.class_id = $2 and s.school_id = $1 and cs.subject_type = 'elective' and s.status = 'active'`,
    [schoolId, classId]
  );
  if (electives.length === 0) {
    if (electiveSubjectId) throw httpError(400, 'This class has no elective subjects available.');
    return null;
  }
  if (!electiveSubjectId) throw httpError(400, 'Select exactly one elective subject for this student.');
  if (!electives.some((subject) => subject.id === electiveSubjectId)) {
    throw httpError(400, 'The selected elective is not offered by this class.');
  }
  return electiveSubjectId;
}

async function loadPrefix(schoolId, level = null) {
  if (level) {
    const section = await queryOne(
      'select prefix from admission_level_settings where school_id = $1 and level = $2',
      [schoolId, level]
    );
    if (section) return section.prefix || '';
  }

  const settings = await queryOne('select admission_prefix from settings where school_id = $1', [schoolId]);
  return settings.admission_prefix || '';
}


/**
 * Stop two students sharing one admission number, with a clear message.
 */
async function assertAdmissionFree(schoolId, admissionNo, exceptStudentId = null) {
  const used = await queryOne(
    `select full_name
       from students
      where school_id = $1 and lower(admission_no) = lower($2)
        and ($3::uuid is null or id <> $3::uuid)`,
    [schoolId, admissionNo, exceptStudentId]
  );

  if (used) {
    throw httpError(409, `The admission number ${admissionNo} is already used by ${used.full_name}.`);
  }
}


// ---------------------------------------------------------------
// Routes
// ---------------------------------------------------------------

// List students. Teachers only see students in their own classes.
router.get('/', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 2000);
  const { q: search, classId, level, status } = req.query;
  const filter = new SqlFilter();
  filter.add('s.school_id = ?', req.user.schoolId);

  if (req.user.role === 'teacher') {
    filter.add(
      `s.class_id in (
         select class_id from teacher_assignments
          where school_id = ? and teacher_id = ? and status = 'active'
       )`,
      req.user.schoolId,
      req.user.id
    );
  }

  if (search) {
    filter.add('(s.admission_no ilike ? or s.full_name ilike ?)', `%${search}%`);
  }

  if (classId) filter.add('s.class_id = ?', classId);
  if (level) filter.add('c.level = ?', level);
  if (status) filter.add('s.status = ?', status);

  const count = await queryOne(
    `select count(*)::int as total
       from students s
       join classes c on c.id = s.class_id and c.school_id = s.school_id
       ${filter.where}`,
    filter.params
  );

  const { rows } = await query(
    `${SELECT_STUDENT}
     ${filter.where}
     order by s.full_name
     limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows, total: count.total, page, limit });
});


// The highest admission number used with the current prefix, so the admin
// knows where to continue from. (Must stay above the "/:id" route.)
router.get('/last-admission', adminOnly, async (req, res) => {
  const classRow = req.query.classId
    ? await queryOne('select level from classes where school_id = $1 and id = $2', [req.user.schoolId, req.query.classId])
    : null;
  if (req.query.classId && !classRow) throw httpError(404, 'Class not found.');
  const prefix = await loadPrefix(req.user.schoolId, classRow?.level || null);

  const last = await queryOne(
    `select admission_no as "admissionNo",
            substring(admission_no from char_length($1) + 1) as suffix
       from students
      where school_id = $3 and admission_no like $2
        and substring(admission_no from char_length($1) + 1) ~ '^[0-9]+$'
      order by substring(admission_no from char_length($1) + 1)::bigint desc
      limit 1`,
    [prefix, `${prefix}%`, req.user.schoolId]
  );

  // Next number keeps the same width, for example 0042 -> 0043
  const nextNumber = last
    ? String(Number(last.suffix) + 1).padStart(last.suffix.length, '0')
    : '0001';

  res.json({
    prefix,
    lastAdmissionNo: last ? last.admissionNo : null,
    nextNumber,
  });
});


router.get('/:id', async (req, res) => {
  const student = await queryOne(`${SELECT_STUDENT} where s.school_id = $1 and s.id = $2`, [req.user.schoolId, req.params.id]);

  if (!student) {
    throw httpError(404, 'Student not found.');
  }

  if (!(await canViewClass(req.user, student.classId))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }

  res.json(student);
});


router.post('/', adminOnly, requireFeature('student_management'), async (req, res) => {
  const student = createSchema.parse(req.body);
  // Keep the existing admission-number format; select only the prefix by the student's class section.
  const classRow = await queryOne('select level from classes where school_id = $1 and id = $2', [req.user.schoolId, student.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');
  const admissionNo = student.admissionNumber.includes('/')
    ? student.admissionNumber
    : `${await loadPrefix(req.user.schoolId, classRow.level)}${student.admissionNumber}`;

  await assertAdmissionFree(req.user.schoolId, admissionNo);
  await validateElective(student.classId, student.electiveSubjectId || null, req.user.schoolId);

  const created = await queryOne(`${INSERT_STUDENT} returning id`, studentValues(student, admissionNo, req.user.schoolId));

  await logActivity(req.user, 'Student created', `${student.name} (${admissionNo})`);

  res.status(201).json(await queryOne(`${SELECT_STUDENT} where s.school_id = $1 and s.id = $2`, [req.user.schoolId, created.id]));
});


router.put('/:id', adminOnly, async (req, res) => {
  const student = updateSchema.parse(req.body);

  await assertAdmissionFree(req.user.schoolId, student.admissionNo, req.params.id);
  await validateElective(student.classId, student.electiveSubjectId || null, req.user.schoolId);

  const updated = await queryOne(
    `update students
        set admission_no = $1,  full_name = $2,      gender = $3,
            dob = $4,           class_id = $5,       elective_subject_id = $6,
            guardian_name = $7, guardian_phone = $8, guardian_email = $9,
            admission_date = $10, status = $11
      where school_id = $12 and id = $13
      returning id`,
    [...studentValues(student, student.admissionNo, req.user.schoolId).slice(1), req.user.schoolId, req.params.id]
  );

  if (!updated) {
    throw httpError(404, 'Student not found.');
  }

  await logActivity(req.user, 'Student updated', student.name);

  res.json(await queryOne(`${SELECT_STUDENT} where s.school_id = $1 and s.id = $2`, [req.user.schoolId, updated.id]));
});


// Deleting a student also deletes their assessments (ON DELETE CASCADE).
router.delete('/:id', adminOnly, async (req, res) => {
  const removed = await queryOne(
    'delete from students where school_id = $1 and id = $2 returning full_name',
    [req.user.schoolId, req.params.id]
  );

  if (!removed) {
    throw httpError(404, 'Student not found.');
  }

  await logActivity(req.user, 'Student deleted', removed.full_name);

  res.json({ ok: true });
});


// Bulk import. The browser reads the Excel file and sends the rows as JSON.
router.post('/import', adminOnly, requireFeature('student_management'), async (req, res) => {
  const rows = z.array(z.record(z.any())).min(1).max(2000).parse(req.body.rows);
  const defaultPrefix = await loadPrefix(req.user.schoolId);
  const { rows: configuredPrefixes } = await query('select level, prefix from admission_level_settings where school_id = $1', [req.user.schoolId]);
  const prefixByLevel = Object.fromEntries(configuredPrefixes.map((row) => [row.level, row.prefix]));
  
  const classRows = (await query('select id, name, level from classes where school_id = $1', [req.user.schoolId])).rows;
  const classByName = new Map(classRows.map((c) => [c.name.toLowerCase(), c]));
  const educationSections = await getEducationLevelSettings();
  const { rows: offered } = await query(`select cs.class_id as "classId", s.id as "subjectId", s.code, cs.subject_type as type from class_subjects cs join subjects s on s.id = cs.subject_id where cs.school_id = $1 and s.school_id = $1 and s.status = 'active'`, [req.user.schoolId]);
  const offeredByClass = new Map();
  for (const subject of offered) { if (!offeredByClass.has(subject.classId)) offeredByClass.set(subject.classId, []); offeredByClass.get(subject.classId).push(subject); }

  const existing = (await query('select lower(admission_no) as admission_no from students where school_id = $1', [req.user.schoolId])).rows;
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
      // "0001" gets the prefix configured for the selected class section.
      const entered = parsed.data.admissionNo;
      const classInfo = classByName.get(parsed.data.className.toLowerCase());
      const classId = classInfo?.id || null;
      const prefix = classInfo ? (prefixByLevel[classInfo.level] ?? defaultPrefix) : defaultPrefix;
      const admissionNo = entered.includes('/') ? entered : `${prefix}${entered}`;

      if (!classInfo) {
        problems.push(`className: class "${parsed.data.className}" not found`);
      }
      let electiveSubjectId = null;
      if (classInfo) {
        const code = parsed.data.electiveSubjectCode.toLowerCase();
        const sectionAllowsElectives = educationSections[classInfo.level]?.electivesEnabled === true;
        const classElectives = (offeredByClass.get(classId) || []).filter((subject) => subject.type === 'elective');

        if (!sectionAllowsElectives) {
          if (code) problems.push(`ElectiveSubjectCode: elective courses are disabled for the ${classInfo.level} section in School settings`);
        } else if (classElectives.length) {
          const match = classElectives.find((subject) => subject.code.toLowerCase() === code);
          if (!code) problems.push('ElectiveSubjectCode: required because this class has elective subjects');
          else if (!match) problems.push(`ElectiveSubjectCode: ${parsed.data.electiveSubjectCode} is not an elective offered by ${parsed.data.className}`);
          else electiveSubjectId = match.subjectId;
        } else if (code) {
          problems.push('ElectiveSubjectCode: this class has no elective subjects');
        }
      }

      if (usedNumbers.has(admissionNo.toLowerCase())) {
        problems.push(`admissionNo: ${admissionNo} is already used`);
      }

      if (problems.length === 0) {
        usedNumbers.add(admissionNo.toLowerCase());
        accepted.push({ ...parsed.data, classId, electiveSubjectId, admissionNo });
      }
    }

    if (problems.length > 0) {
      // +2 because row 1 of the sheet is the header
      rejected.push({ row: index + 2, admissionNo: raw.admissionNo || '', errors: problems });
    }
  });

  await transaction(async (client) => {
    for (const student of accepted) {
      await client.query(INSERT_STUDENT, studentValues(student, student.admissionNo, req.user.schoolId));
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
