import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';

const router = Router();

const STATUSES = ['present', 'absent', 'late', 'excused'];
const LEVEL_ORDER = `array_position(array['Nursery', 'Primary', 'JSS', 'SSS'], c.level)`;

// Today's date in Nigeria (YYYY-MM-DD), so a late-evening save is not rejected as "tomorrow".
const todayInLagos = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });


/**
 * Admins can take attendance for any class. A teacher can for classes where they
 * are the class teacher or have an assignment.
 */
async function canTakeAttendance(user, classId) {
  if (user.role === 'admin') {
    return true;
  }

  const row = await queryOne(
    `select 1
       from classes c
      where c.id = $1
        and (c.class_teacher_id = $2
             or c.id in (select class_id from teacher_assignments
                          where teacher_id = $2 and status = 'active'))`,
    [classId, user.id]
  );

  return Boolean(row);
}


const sheetSchema = z.object({
  classId: z.string().uuid(),
  date: z.string().date(),
});

const bulkSchema = z.object({
  classId: z.string().uuid(),
  date: z.string().date(),
  records: z
    .array(z.object({ studentId: z.string().uuid(), status: z.enum(STATUSES) }))
    .min(1, 'Mark at least one student')
    .max(500),
});

const summarySchema = z.object({
  classId: z.string().uuid(),
  from: z.string().date(),
  to: z.string().date(),
});


// Classes this person can take attendance for.
router.get('/classes', async (req, res) => {
  const isAdmin = req.user.role === 'admin';

  const { rows } = await query(
    `select c.id, c.name, c.level
       from classes c
      where c.status = 'active'
        and ($1::boolean
             or c.class_teacher_id = $2
             or c.id in (select class_id from teacher_assignments
                          where teacher_id = $2 and status = 'active'))
      order by ${LEVEL_ORDER}, c.name`,
    [isAdmin, req.user.id]
  );

  res.json({ data: rows });
});


// Every active student of the class, with the status already saved for that day (if any).
router.get('/sheet', async (req, res) => {
  const { classId, date } = sheetSchema.parse(req.query);

  if (!(await canTakeAttendance(req.user, classId))) {
    throw httpError(403, 'You cannot take attendance for this class.');
  }

  const { rows } = await query(
    `select s.id as "studentId",
            s.full_name as name,
            s.admission_no as "admissionNo",
            a.status
       from students s
       left join attendance a
              on a.student_id = s.id and a.attendance_date = $2
      where s.class_id = $1 and s.status = 'Active'
      order by s.full_name`,
    [classId, date]
  );

  res.json({ data: rows });
});


// Save the attendance of a whole class for one day. Saving again updates the day.
router.put('/bulk', async (req, res) => {
  const input = bulkSchema.parse(req.body);

  if (input.date > todayInLagos()) {
    throw httpError(400, 'You cannot take attendance for a future date.');
  }

  if (!(await canTakeAttendance(req.user, input.classId))) {
    throw httpError(403, 'You cannot take attendance for this class.');
  }

  const studentIds = input.records.map((record) => record.studentId);

  if (new Set(studentIds).size !== studentIds.length) {
    throw httpError(400, 'A student appears more than once.');
  }

  const inClass = await queryOne(
    `select count(*)::int as total
       from students
      where class_id = $1 and status = 'Active' and id = any($2)`,
    [input.classId, studentIds]
  );

  if (inClass.total !== studentIds.length) {
    throw httpError(400, 'Some students are not active members of this class.');
  }

  const classRow = await queryOne('select name from classes where id = $1', [input.classId]);

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  await transaction(async (client) => {
    await client.query(
      `insert into attendance (student_id, class_id, attendance_date, status, marked_by)
       select s.student_id, $2::uuid, $3::date, s.status, $4::uuid
         from unnest($1::uuid[], $5::text[]) as s(student_id, status)
       on conflict (student_id, attendance_date)
       do update set status = excluded.status,
                     class_id = excluded.class_id,
                     marked_by = excluded.marked_by,
                     updated_at = now()`,
      [studentIds, input.classId, input.date, req.user.id, input.records.map((record) => record.status)]
    );

    const count = (status) => input.records.filter((record) => record.status === status).length;

    await logActivity(
      req.user,
      'Attendance saved',
      `${classRow.name}, ${input.date}: ${count('present')} present, ${count('absent')} absent, ${count('late')} late, ${count('excused')} excused`,
      client
    );
  });

  res.json({ saved: input.records.length });
});


// Totals per student for a date range. Present and late count as attended;
// excused days are left out of the rate.
router.get('/summary', async (req, res) => {
  const { classId, from, to } = summarySchema.parse(req.query);

  if (from > to) {
    throw httpError(400, 'The start date must come before the end date.');
  }

  if ((new Date(to) - new Date(from)) / 86400000 > 366) {
    throw httpError(400, 'Choose a range of one year or less.');
  }

  if (!(await canTakeAttendance(req.user, classId))) {
    throw httpError(403, 'You cannot view attendance for this class.');
  }

  const { rows } = await query(
    `select s.id as "studentId",
            s.full_name as name,
            s.admission_no as "admissionNo",
            count(*) filter (where a.status = 'present')::int as present,
            count(*) filter (where a.status = 'absent')::int  as absent,
            count(*) filter (where a.status = 'late')::int    as late,
            count(*) filter (where a.status = 'excused')::int as excused
       from students s
       left join attendance a
              on a.student_id = s.id and a.attendance_date between $2 and $3
      where s.class_id = $1 and s.status = 'Active'
      group by s.id
      order by s.full_name`,
    [classId, from, to]
  );

  const days = await queryOne(
    `select count(distinct attendance_date)::int as total
       from attendance
      where class_id = $1 and attendance_date between $2 and $3`,
    [classId, from, to]
  );

  const data = rows.map((row) => {
    const counted = row.present + row.late + row.absent;

    return {
      ...row,
      rate: counted > 0 ? Math.round(((row.present + row.late) / counted) * 100) : null,
    };
  });

  res.json({ days: days.total, data });
});


export default router;
