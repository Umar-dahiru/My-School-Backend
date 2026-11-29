import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { adminOnly } from '../middleware/auth.js';

const router = Router();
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
  if (user.role === 'admin') return true;
  const row = await queryOne(
    `select 1 from classes c
      where c.id = $1 and
        (c.class_teacher_id = $2 or c.id in
          (select class_id from teacher_assignments where teacher_id = $2 and status = 'active'))`,
    [classId, user.id]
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
      where class_id = $1 and academic_year = $2 and term = $3`,
    [input.classId, input.year, input.term]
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
         on r.student_id = s.id and r.sheet_id = $2
      where (s.class_id = $1 and s.status = 'Active')
         or exists (select 1 from student_class_history h
                     where h.student_id = s.id and h.class_id = $1 and h.academic_year = $3)
      order by s.full_name`,
    [input.classId, sheet?.id || null, input.year]
  );

  res.json({ sheet: sheet || null, data: rows });
});


router.get('/from-daily', async (req, res) => {
  const input = periodSchema.parse(req.query);
  if (!(await canManageClass(req.user, input.classId))) {
    throw httpError(403, 'You cannot view daily attendance for this class.');
  }
  const period = await queryOne(
    `select term_begins::text as "termBegins", school_closes::text as "schoolCloses"
       from report_periods where academic_year = $1 and term = $2`,
    [input.year, input.term]
  );
  if (!period?.termBegins) {
    throw httpError(400, 'Set the term beginning date in Report Settings before importing daily attendance.');
  }
  const endDate = period.schoolCloses || new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  const days = await queryOne(
    `select count(distinct attendance_date)::int as total
       from attendance
      where class_id = $1 and attendance_date between $2::date and $3::date`,
    [input.classId, period.termBegins, endDate]
  );
  if (!days.total) throw httpError(404, 'No daily attendance records were found for this term.');
  const { rows } = await query(
    `select s.id as "studentId",
            count(a.id) filter (where a.status = 'present')::int as present,
            count(a.id) filter (where a.status = 'absent')::int as absent,
            count(a.id) filter (where a.status = 'late')::int as late,
            count(a.id) filter (where a.status = 'excused')::int as excused
       from students s
       left join attendance a on a.student_id = s.id and a.class_id = $1
        and a.attendance_date between $2::date and $3::date
      where (s.class_id = $1 and s.status = 'Active')
         or exists (select 1 from student_class_history h
                     where h.student_id = s.id and h.class_id = $1 and h.academic_year = $4)
      group by s.id
      order by s.full_name`,
    [input.classId, period.termBegins, endDate, input.year]
  );
  res.json({ totalSchoolDays: days.total, data: rows, from: period.termBegins, to: endDate });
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
      where (s.class_id = $1 and s.status = 'Active')
         or exists (select 1 from student_class_history h
                     where h.student_id = s.id and h.class_id = $1 and h.academic_year = $2)`,
    [input.classId, input.year]
  );
  const expected = new Set(students.map((s) => s.id));
  if (students.length !== ids.length || ids.some((id) => !expected.has(id))) {
    throw httpError(400, 'Attendance must include every active student in the selected class exactly once.');
  }

  const classRow = await queryOne('select name from classes where id = $1', [input.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');

  await transaction(async (client) => {
    const existing = await client.query(
      `select id, status from term_attendance_sheets
        where class_id = $1 and academic_year = $2 and term = $3 for update`,
      [input.classId, input.year, input.term]
    );
    if (existing.rows[0] && existing.rows[0].status !== 'draft') {
      throw httpError(409, 'This term attendance sheet is submitted or approved. An administrator must reopen it before editing.');
    }
    const saved = await client.query(
      `insert into term_attendance_sheets
        (class_id, academic_year, term, total_school_days, status, created_by, updated_at)
       values ($1, $2, $3, $4, 'draft', $5, now())
       on conflict (class_id, academic_year, term)
       do update set total_school_days = excluded.total_school_days,
                     status = 'draft', updated_at = now()
       returning id`,
      [input.classId, input.year, input.term, input.totalSchoolDays, req.user.id]
    );
    const sheetId = saved.rows[0].id;
    await client.query('delete from term_attendance_records where sheet_id = $1', [sheetId]);
    await client.query(
      `insert into term_attendance_records
        (sheet_id, student_id, present, absent, late, excused)
       select $1, x.student_id, x.present, x.absent, x.late, x.excused
         from unnest($2::uuid[], $3::int[], $4::int[], $5::int[], $6::int[])
           as x(student_id, present, absent, late, excused)`,
      [sheetId, ids, input.records.map(r=>r.present), input.records.map(r=>r.absent),
        input.records.map(r=>r.late), input.records.map(r=>r.excused)]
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
      where class_id = $1 and academic_year = $2 and term = $3 and status = 'draft'
      returning id`,
    [input.classId, input.year, input.term]
  );
  if (!result.rowCount) throw httpError(409, 'Save a draft first, or this sheet has already been submitted.');
  res.json({ submitted: true });
});

router.patch('/review', adminOnly, async (req, res) => {
  const input = periodSchema.extend({ decision: z.enum(['approve', 'reopen']), note: z.string().trim().max(300).default('') }).parse(req.body);
  const status = input.decision === 'approve' ? 'approved' : 'draft';
  const result = await query(
    `update term_attendance_sheets
        set status = $4, reviewed_by = $5, reviewed_at = now(),
            review_note = $6, updated_at = now()
      where class_id = $1 and academic_year = $2 and term = $3
        and (( $7::text = 'approve' and status = 'submitted')
          or ($7::text = 'reopen' and status in ('submitted', 'approved')))
      returning id`,
    [input.classId, input.year, input.term, status, req.user.id, input.note,
      input.decision]
  );
  if (!result.rowCount) throw httpError(409, 'The sheet is not in a state that can receive this decision.');
  res.json({ status });
});

export default router;
