import { Router } from 'express';
import { requireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { adminOnly } from '../middleware/auth.js';

const router = Router();

// This optional module is available only with an active school subscription.
router.use(requireFeature(FEATURE_KEYS.ATTENDANCE));

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}
const TERMS = ['First Term', 'Second Term', 'Third Term'];
const periodSchema = z.object({
  classId: z.string().uuid(),
  year: z.string().trim().min(4).max(20),
  term: z.enum(TERMS),
});
const sheetSchema = periodSchema.extend({
  totalSchoolDays: z.number().int().min(1).max(366),
  records: z.array(z.object({
    studentId: z.string().uuid(),
    present: z.number().int().min(0).max(366),
    absent: z.number().int().min(0).max(366),
    late: z.number().int().min(0).max(366),
    excused: z.number().int().min(0).max(366),
  }).strict()).min(1).max(500),
}).strict();

async function canManageClass(user, classId) {
  if (user.role === 'admin' || user.role === 'academic_coordinator') return true;
  const row = await queryOne(
    `select 1 from classes c
      where c.school_id = $1 and c.id = $2 and
        (c.class_teacher_id = $3 or c.id in
          (select class_id from teacher_assignments where school_id = $1 and teacher_id = $3 and status = 'active'))`,
    [currentSchoolId(), classId, user.id]
  );
  return Boolean(row);
}

router.get('/sheet', async (req, res) => {
  const input = periodSchema.parse(req.query);
  if (!(await canManageClass(req.user, input.classId))) {
    throw httpError(403, 'You cannot view term attendance for this class.');
  }

  const sheet = await queryOne(
    `select id, total_school_days as "totalSchoolDays", status,
            created_at as "createdAt", reviewed_at as "reviewedAt"
       from term_attendance_sheets
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4`,
    [currentSchoolId(), input.classId, input.year, input.term]
  );
  const { rows } = await query(
    `select s.id as "studentId", s.full_name as name, s.admission_no as "admissionNo",
            coalesce(r.present, 0)::int as present,
            coalesce(r.absent, 0)::int as absent,
            coalesce(r.late, 0)::int as late,
            coalesce(r.excused, 0)::int as excused,
            (r.student_id is not null) as saved
       from students s
       left join term_attendance_records r
         on r.school_id = s.school_id and r.student_id = s.id and r.sheet_id = $2
      where s.school_id = $4 and ((s.class_id = $1 and s.status = 'Active')
         or exists (select 1 from student_class_history h
                     where h.school_id = $4 and h.student_id = s.id and h.class_id = $1 and h.academic_year = $3))
      order by s.full_name`,
    [input.classId, sheet?.id || null, input.year, currentSchoolId()]
  );

  res.json({ sheet: sheet || null, data: rows });
});


router.put('/sheet', async (req, res) => {
  const input = sheetSchema.parse(req.body);
  if (!(await canManageClass(req.user, input.classId))) {
    throw httpError(403, 'You cannot edit term attendance for this class.');
  }
  const ids = input.records.map((r) => r.studentId);
  if (new Set(ids).size !== ids.length) throw httpError(400, 'A student appears more than once.');
  for (const r of input.records) {
    if (r.present + r.absent + r.late + r.excused !== input.totalSchoolDays) {
      throw httpError(400, 'For every student, Present + Absent + Late + Excused must equal total school days.');
    }
  }

  const { rows: students } = await query(
    `select s.id from students s
      where s.school_id = $1 and ((s.class_id = $2 and s.status = 'Active')
         or exists (select 1 from student_class_history h
                     where h.school_id = $1 and h.student_id = s.id and h.class_id = $2 and h.academic_year = $3))`,
    [currentSchoolId(), input.classId, input.year]
  );
  const expected = new Set(students.map((s) => s.id));
  if (students.length !== ids.length || ids.some((id) => !expected.has(id))) {
    throw httpError(400, 'Attendance must include every active student in the selected class exactly once.');
  }

  const classRow = await queryOne('select name from classes where school_id = $1 and id = $2', [currentSchoolId(), input.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  await transaction(async (client) => {
    const existing = await client.query(
      `select id, status from term_attendance_sheets
        where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4 for update`,
      [currentSchoolId(), input.classId, input.year, input.term]
    );
    if (existing.rows[0] && existing.rows[0].status !== 'draft') {
      throw httpError(409, 'This term attendance sheet is submitted or approved. An administrator must reopen it before editing.');
    }
    const saved = await client.query(
      `insert into term_attendance_sheets
        (school_id, class_id, academic_year, term, total_school_days, status, created_by, updated_at)
       values ($1, $2, $3, $4, $5, 'draft', $6, now())
       on conflict (school_id, class_id, academic_year, term)
       do update set total_school_days = excluded.total_school_days,
                     status = 'draft', updated_at = now()
       returning id`,
      [currentSchoolId(), input.classId, input.year, input.term, input.totalSchoolDays, req.user.id]
    );
    const sheetId = saved.rows[0].id;
    await client.query(
      `insert into term_attendance_records
        (school_id, sheet_id, student_id, present, absent, late, excused)
       select $1, $2, x.student_id, x.present, x.absent, x.late, x.excused
         from unnest($3::uuid[], $4::int[], $5::int[], $6::int[], $7::int[])
           as x(student_id, present, absent, late, excused)
       on conflict (school_id, sheet_id, student_id)
       do update set present=excluded.present, absent=excluded.absent,
                     late=excluded.late, excused=excluded.excused
       where row(term_attendance_records.present,term_attendance_records.absent,
                 term_attendance_records.late,term_attendance_records.excused)
         is distinct from row(excluded.present,excluded.absent,excluded.late,excluded.excused)`,
      [currentSchoolId(), sheetId, ids, input.records.map(r=>r.present), input.records.map(r=>r.absent),
        input.records.map(r=>r.late), input.records.map(r=>r.excused)]
    );
    await client.query(
      'delete from term_attendance_records where school_id=$1 and sheet_id=$2 and not (student_id = any($3::uuid[]))',
      [currentSchoolId(), sheetId, ids]
    );
    await logActivity(req.user, 'Term attendance saved',
      `${classRow.name}, ${input.year}, ${input.term}: ${input.totalSchoolDays} school days, ${ids.length} students`, client);
  });
  res.json({ saved: ids.length, status: 'draft' });
});

router.post('/submit', async (req, res) => {
  const input = periodSchema.parse(req.body);
  if (!(await canManageClass(req.user, input.classId))) {
    throw httpError(403, 'You cannot submit term attendance for this class.');
  }
  const result = await query(
    `update term_attendance_sheets set status = 'submitted', submitted_at = now(), updated_at = now()
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4 and status = 'draft'
      returning id`,
    [currentSchoolId(), input.classId, input.year, input.term]
  );
  if (!result.rowCount) throw httpError(409, 'Save a draft first, or this sheet has already been submitted.');
  res.json({ submitted: true });
});

router.patch('/review', adminOnly, async (req, res) => {
  const input = periodSchema.extend({ decision: z.enum(['approve', 'reopen']), note: z.string().trim().max(300).default('') }).parse(req.body);
  const status = input.decision === 'approve' ? 'approved' : 'draft';
  const result = await query(
    `update term_attendance_sheets
        set status = $5, reviewed_by = $6, reviewed_at = now(),
            review_note = $7, updated_at = now()
      where school_id = $1 and class_id = $2 and academic_year = $3 and term = $4
        and (( $8::text = 'approve' and status = 'submitted')
          or ($8::text = 'reopen' and status in ('submitted', 'approved')))
      returning id`,
    [currentSchoolId(), input.classId, input.year, input.term, status, req.user.id, input.note,
      input.decision]
  );
  if (!result.rowCount) throw httpError(409, 'The sheet is not in a state that can receive this decision.');
  res.json({ status });
});

export default router;
