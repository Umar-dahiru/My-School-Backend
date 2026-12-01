import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';

const router = Router();
const TERMS = ['First Term', 'Second Term', 'Third Term'];
const fields = ['present', 'absent', 'late', 'excused'];
const keySchema = z.object({ classId: z.string().uuid(), year: z.string().trim().min(4).max(20), term: z.enum(TERMS) });
const saveSchema = keySchema.extend({
  totalSchoolDays: z.number().int().min(1).max(366),
  records: z.array(z.object({
    studentId: z.string().uuid(),
    present: z.number().int().min(0).max(366),
    absent: z.number().int().min(0).max(366),
    late: z.number().int().min(0).max(366),
    excused: z.number().int().min(0).max(366),
  })).min(1).max(500),
});
const reviewSchema = keySchema.extend({ decision: z.enum(['approve', 'reopen']), note: z.string().trim().max(300).default('') });

async function canAccessClass(user, classId) {
  if (user.role === 'admin') return true;
  const row = await queryOne(
    `select 1 from classes c where c.id = $1
      and (c.class_teacher_id = $2 or c.id in
        (select class_id from teacher_assignments where teacher_id = $2 and status = 'active'))`,
    [classId, user.id]
  );
  return Boolean(row);
}
async function getSheet(classId, year, term) {
  return queryOne(
    `select id, total_school_days as "totalSchoolDays", status,
            submitted_at as "submittedAt", approved_at as "approvedAt", note
       from term_attendance_sheets where class_id = $1 and academic_year = $2 and term = $3`,
    [classId, year, term]
  );
}

router.get('/sheet', async (req, res) => {
  const input = keySchema.parse(req.query);
  if (!(await canAccessClass(req.user, input.classId))) throw httpError(403, 'You cannot view attendance for this class.');
  const sheet = await getSheet(input.classId, input.year, input.term);
  const { rows } = await query(
    `select s.id as "studentId", s.full_name as name, s.admission_no as "admissionNo",
            coalesce(r.present, 0)::int as present, coalesce(r.absent, 0)::int as absent,
            coalesce(r.late, 0)::int as late, coalesce(r.excused, 0)::int as excused
       from students s
       left join term_attendance_records r on r.student_id = s.id and r.sheet_id = $2
      where s.class_id = $1 and s.status = 'Active' order by s.full_name`,
    [input.classId, sheet?.id || null]
  );
  res.json({ sheet: sheet || null, data: rows });
});

router.get('/from-daily', async (req, res) => {
  const input = keySchema.parse(req.query);
  if (!(await canAccessClass(req.user, input.classId))) throw httpError(403, 'You cannot view attendance for this class.');
  const days = await queryOne(
    'select count(distinct attendance_date)::int as total from attendance where class_id = $1',
    [input.classId]
  );
  const { rows } = await query(
    `select s.id as "studentId",
            count(a.id) filter (where a.status = 'present')::int as present,
            count(a.id) filter (where a.status = 'absent')::int as absent,
            count(a.id) filter (where a.status = 'late')::int as late,
            count(a.id) filter (where a.status = 'excused')::int as excused
       from students s left join attendance a on a.student_id = s.id and a.class_id = $1
      where s.class_id = $1 and s.status = 'Active'
      group by s.id order by s.full_name`,
    [input.classId]
  );
  res.json({ totalSchoolDays: days.total, data: rows });
});

router.put('/sheet', async (req, res) => {
  const input = saveSchema.parse(req.body);
  if (!(await canAccessClass(req.user, input.classId))) throw httpError(403, 'You cannot edit attendance for this class.');
  if (new Set(input.records.map(r => r.studentId)).size !== input.records.length) throw httpError(400, 'A student appears more than once.');
  if (input.records.some(r => fields.reduce((sum, field) => sum + r[field], 0) !== input.totalSchoolDays)) {
    throw httpError(400, 'Each student\'s attendance totals must equal total school days.');
  }
  const active = await queryOne(
    `select count(*)::int as total from students
      where class_id = $1 and status = 'Active' and id = any($2::uuid[])`,
    [input.classId, input.records.map(r => r.studentId)]
  );
  if (active.total !== input.records.length) throw httpError(400, 'Some students are not active members of this class.');
  const classRow = await queryOne('select name from classes where id = $1', [input.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');
  await transaction(async client => {
    const existing = await client.query(
      'select id, status from term_attendance_sheets where class_id = $1 and academic_year = $2 and term = $3 for update',
      [input.classId, input.year, input.term]
    );
    if (existing.rows[0] && existing.rows[0].status !== 'draft') throw httpError(409, 'This term attendance sheet is locked. An administrator must reopen it.');
    const sheet = await client.query(
      `insert into term_attendance_sheets (class_id, academic_year, term, total_school_days, status, created_by, updated_by)
       values ($1, $2, $3, $4, 'draft', $5, $5)
       on conflict (class_id, academic_year, term)
       do update set total_school_days = excluded.total_school_days, updated_by = excluded.updated_by, updated_at = now()
       returning id`,
      [input.classId, input.year, input.term, input.totalSchoolDays, req.user.id]
    );
    const sheetId = sheet.rows[0].id;
    await client.query('delete from term_attendance_records where sheet_id = $1', [sheetId]);
    for (const record of input.records) {
      await client.query(
        'insert into term_attendance_records (sheet_id, student_id, present, absent, late, excused) values ($1, $2, $3, $4, $5, $6)',
        [sheetId, record.studentId, record.present, record.absent, record.late, record.excused]
      );
    }
    await logActivity(req.user, 'Term attendance saved', `${classRow.name}, ${input.year} ${input.term}: ${input.totalSchoolDays} school days`, client);
  });
  res.json({ saved: input.records.length });
});

router.post('/submit', async (req, res) => {
  const input = keySchema.parse(req.body);
  if (!(await canAccessClass(req.user, input.classId))) throw httpError(403, 'You cannot submit attendance for this class.');
  const sheet = await getSheet(input.classId, input.year, input.term);
  if (!sheet) throw httpError(404, 'Save the term attendance sheet before submitting it.');
  if (sheet.status !== 'draft') throw httpError(409, 'Only a draft sheet can be submitted.');
  await query(
    `update term_attendance_sheets set status = 'submitted', submitted_at = now(), updated_by = $4, updated_at = now()
      where class_id = $1 and academic_year = $2 and term = $3 and status = 'draft'`,
    [input.classId, input.year, input.term, req.user.id]
  );
  await logActivity(req.user, 'Term attendance submitted', `${input.year} ${input.term}`);
  res.json({ status: 'submitted' });
});

router.patch('/review', adminOnly, async (req, res) => {
  const input = reviewSchema.parse(req.body);
  const next = input.decision === 'approve' ? 'approved' : 'draft';
  const sheet = await getSheet(input.classId, input.year, input.term);
  if (!sheet) throw httpError(404, 'Term attendance sheet not found.');
  if (input.decision === 'approve' && sheet.status !== 'submitted') throw httpError(409, 'Only submitted sheets can be approved.');
  if (input.decision === 'reopen' && !['submitted', 'approved'].includes(sheet.status)) throw httpError(409, 'Only submitted or approved sheets can be reopened.');
  await query(
    `update term_attendance_sheets
        set status = $4, approved_by = case when $4 = 'approved' then $5 else null end,
            approved_at = case when $4 = 'approved' then now() else null end,
            note = $6, updated_by = $5, updated_at = now()
      where class_id = $1 and academic_year = $2 and term = $3`,
    [input.classId, input.year, input.term, next, req.user.id, input.note]
  );
  await logActivity(req.user, next === 'approved' ? 'Term attendance approved' : 'Term attendance reopened', `${input.year} ${input.term}`);
  res.json({ status: next });
});
export default router;
