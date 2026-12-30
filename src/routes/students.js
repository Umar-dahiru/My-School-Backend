import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly, requireRole } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature, hasActiveFeature } from '../utils/featureAccess.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';
import { canManageStudentPhoto } from '../utils/studentPhotoAccess.js';
import { SqlFilter, getPagination, emptyToNull } from '../utils/filters.js';
import { electivesEnabledForLevel, getEducationLevelSettings } from '../utils/educationSettings.js';
import { currentStudentPhotoStorage } from '../utils/studentPhotoStorage.js';

const router = Router();
router.use(requireRole('admin', 'teacher'));


// ---------------------------------------------------------------
// Validation
//
// Admission numbers are stored exactly as entered by the school.
// Historical values with prefixes remain unchanged and unique within each school.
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

// Adding a student: store the full admission number supplied by the administrator.
const createSchema = z.object({
  ...studentFields,
  admissionNumber: z
    .string()
    .trim()
    .min(1, 'Enter the admission number')
    .regex(/^[A-Za-z0-9/-]+$/, 'Use letters, numbers, dashes or / only'),
  classId: z.string().uuid(),
});

// Editing a student: the full admission number can be corrected.
const updateSchema = z.object({
  ...studentFields,
  admissionNo: z.string().trim().min(1, 'Enter the admission number'),
  classId: z.string().uuid(),
});

// Excel import: preserve the admission number supplied in the workbook.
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
         s.status,
         s.photo_path is not null as "hasPhoto"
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
  const { q: search, classId, level, status, photoStatus } = req.query;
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
  if (photoStatus === 'missing') filter.add('s.photo_path is null');
  if (photoStatus === 'has_photo') filter.add('s.photo_path is not null');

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


// Suggest the next numeric admission number. Existing prefixed values remain
// readable; new admissions are stored exactly as entered.
router.get('/last-admission', adminOnly, async (req, res) => {
  if (req.query.classId) {
    const classExists = await queryOne(
      'select 1 from classes where school_id = $1 and id = $2',
      [req.user.schoolId, req.query.classId]
    );
    if (!classExists) throw httpError(404, 'Class not found.');
  }

  const last = await queryOne(
    `select admission_no as "admissionNo",
            regexp_replace(admission_no, '^.*[/ -]', '') as suffix
       from students
      where school_id = $1
        and ($2::uuid is null or class_id = $2::uuid)
        and regexp_replace(admission_no, '^.*[/ -]', '') ~ '^[0-9]+$'
      order by regexp_replace(admission_no, '^.*[/ -]', '')::bigint desc
      limit 1`,
    [req.user.schoolId, req.query.classId || null]
  );

  const nextNumber = last
    ? String(Number(last.suffix) + 1).padStart(last.suffix.length, '0')
    : '0001';
  res.json({ lastAdmissionNo: last ? last.admissionNo : null, nextNumber });
});

router.get('/photo-feature-access', async (_req, res) => {
  const enabled = await hasActiveFeature('student_passport_photos');
  res.json({
    enabled,
    storageConfigured: Boolean(currentStudentPhotoStorage()),
    requiredTier: 3,
    message: enabled ? null : 'Student passport photos are a Tier 3 feature. Upgrade your school subscription to unlock photo uploads.',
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

function studentPhotoStorage() {
  const storage = currentStudentPhotoStorage();
  if (!storage) throw httpError(503, 'Student photo storage is not configured yet. Please contact the platform administrator.');
  return storage;
}

function photoStorageUnavailable() {
  return httpError(503, 'Photo storage is temporarily unavailable or its free daily limit has been reached. Please try again later.');
}

function decodeJpegDataUrl(dataUrl) {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl || '');
  if (!match) throw httpError(400, 'Upload a JPEG passport photo.');
  let binary;
  try { binary = atob(match[1]); } catch { throw httpError(400, 'The uploaded photo is not valid JPEG data.'); }
  if (!binary || binary.length > 200 * 1024) throw httpError(413, 'The compressed photo must be 200 KB or smaller.');
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw httpError(400, 'The uploaded file is not a valid JPEG image.');
  }
  return bytes;
}

function encodeBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

// These routes inherit authenticate + requireSchoolMembership from app.js.
// Future QR verification may add a narrowly scoped token check here; do not
// expose a public photo URL or weaken the normal staff session requirement.
router.post('/:id/photo', adminOnly, requireFeature('student_passport_photos'), async (req, res) => {
  const parsed = z.object({ dataUrl: z.string().min(1).max(280_000) }).safeParse(req.body);
  if (!parsed.success) throw httpError(400, 'Choose a valid passport photo and try again.');

  const student = await queryOne(
    'select id, class_id as "classId", photo_path as "photoPath" from students where school_id = $1 and id = $2',
    [req.user.schoolId, req.params.id]
  );
  if (!student) throw httpError(404, 'Student not found.');
  if (!(await canManageStudentPhoto(req.user, student.classId))) {
    throw httpError(403, 'Only a school administrator can add, change or remove student photos. Teachers can view photos in their assigned classes.');
  }

  const bytes = decodeJpegDataUrl(parsed.data.dataUrl);
  const storage = studentPhotoStorage();
  const objectKey = `photos/${req.user.schoolId}/${student.id}.jpg`;

  try {
    await storage.save({ path: objectKey, bytes });
  } catch (error) {
    console.error('Student photo KV save failed:', error.message);
    throw photoStorageUnavailable();
  }

  await queryOne(
    'update students set photo_path = $1 where school_id = $2 and id = $3 returning id',
    [objectKey, req.user.schoolId, student.id]
  );

  await logActivity(req.user, student.photoPath ? 'Student passport photo changed' : 'Student passport photo added', student.id);
  res.set('Cache-Control', 'private, no-store');
  res.set('Vary', 'Authorization');
  res.json({ ok: true, hasPhoto: true, dataUrl: parsed.data.dataUrl });
});

router.get('/:id/photo', requireFeature('student_passport_photos'), async (req, res) => {
  const student = await queryOne(
    'select photo_path as "photoPath", class_id as "classId" from students where school_id = $1 and id = $2',
    [req.user.schoolId, req.params.id]
  );
  if (!student) throw httpError(404, 'Student not found.');
  if (!(await canViewClass(req.user, student.classId))) {
    throw httpError(403, 'This student is not in one of your classes.');
  }
  if (!student.photoPath) throw httpError(404, 'This student has no passport photo.');

  let bytes;
  try {
    bytes = await studentPhotoStorage().get(student.photoPath);
  } catch (error) {
    console.error('Student photo KV read failed:', error.message);
    throw photoStorageUnavailable();
  }
  if (!bytes) {
    await query('update students set photo_path = null where school_id = $1 and id = $2', [req.user.schoolId, req.params.id]);
    throw httpError(404, 'The saved student photo is no longer available.');
  }

  res.set('Cache-Control', 'private, no-store');
  res.set('Vary', 'Authorization');
  res.json({ dataUrl: 'data:image/jpeg;base64,' + encodeBase64(bytes) });
});

router.delete('/:id/photo', adminOnly, requireFeature('student_passport_photos'), async (req, res) => {
  const student = await queryOne(
    'select photo_path as "photoPath", class_id as "classId" from students where school_id = $1 and id = $2',
    [req.user.schoolId, req.params.id]
  );
  if (!student) throw httpError(404, 'Student not found.');
  if (!(await canManageStudentPhoto(req.user, student.classId))) {
    throw httpError(403, 'You can only manage photos for students in your assigned classes.');
  }
  if (!student.photoPath) return res.json({ ok: true, hasPhoto: false });

  await query('update students set photo_path = null where school_id = $1 and id = $2', [req.user.schoolId, req.params.id]);
  try {
    await studentPhotoStorage().delete(student.photoPath);
  } catch (error) {
    console.error('Student photo KV delete failed:', error.message);
    await logActivity(req.user, 'Student passport photo removed (KV cleanup pending)', req.params.id);
    return res.json({
      ok: true,
      hasPhoto: false,
      warning: 'The photo was removed from the student profile, but its stored copy could not be deleted. Please contact the platform administrator.',
    });
  }
  await logActivity(req.user, 'Student passport photo removed', req.params.id);
  res.json({ ok: true, hasPhoto: false });
});

router.post('/', adminOnly, requireFeature('student_management'), async (req, res) => {
  const student = createSchema.parse(req.body);
  const classRow = await queryOne('select 1 from classes where school_id = $1 and id = $2', [req.user.schoolId, student.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');
  const admissionNo = student.admissionNumber;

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
    'delete from students where school_id = $1 and id = $2 returning id, full_name, photo_path',
    [req.user.schoolId, req.params.id]
  );

  if (!removed) {
    throw httpError(404, 'Student not found.');
  }

  if (removed.photo_path) {
    try { await currentStudentPhotoStorage()?.delete(removed.photo_path); }
    catch (error) { console.error('Deleted student photo cleanup failed:', error.message); }
  }

  if (removed.photo_path) await logActivity(req.user, 'Student passport photo removed with student record', removed.id || req.params.id);
  await logActivity(req.user, 'Student deleted', removed.full_name);

  res.json({ ok: true });
});


// Bulk import. The browser reads the Excel file and sends the rows as JSON.
router.post('/import', adminOnly, requireFeature('student_management'), async (req, res) => {
  const rows = z.array(z.record(z.any())).min(1).max(2000).parse(req.body.rows);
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
      const admissionNo = parsed.data.admissionNo;
      const classInfo = classByName.get(parsed.data.className.toLowerCase());
      const classId = classInfo?.id || null;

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
