import { Router } from 'express';
import { requireFeature as defaultRequireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { adminOnly } from '../middleware/auth.js';
import { isDateLocked } from '../utils/attendanceLock.js';

export function createAttendanceRouter(dependencies = {}) {
  const { requireFeature = defaultRequireFeature } = dependencies;
  const router = Router();

  // This optional module is available only with an active school subscription.
  router.use(requireFeature(FEATURE_KEYS.ATTENDANCE));

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}

const STATUSES = ['present', 'absent', 'late', 'excused'];
const LEVEL_ORDER = `coalesce((select ss.sort_order from school_sections ss where ss.school_id = c.school_id and ss.name = c.level), 9999)`;

// Today's date in Nigeria (YYYY-MM-DD), so a late-evening save is not rejected as "tomorrow".
const todayInLagos = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });


/**
 * Admins can take attendance for any class. A teacher can for classes where they
 * are the class teacher or have an assignment.
 */
async function canTakeAttendance(user, classId) {
  if (user.role === 'admin' || user.role === 'academic_coordinator') {
    return true;
  }

  const row = await queryOne(
    `select 1
       from classes c
      where c.school_id = $1 and c.id = $2
        and (c.class_teacher_id = $3
             or c.id in (select class_id from teacher_assignments
                          where school_id = $1 and teacher_id = $3 and status = 'active'))`,
    [currentSchoolId(), classId, user.id]
  );

  return Boolean(row);
}


/**
 * Is this date locked for this person?
 *
 * Administrators are never locked. A teacher can take or change attendance for today
 * and the previous N days (N is in Settings). Older dates need a request that an
 * administrator has approved, and the approval lasts for a limited time.
 */
async function lockState(user, classId, date) {
  if (user.role === 'admin') {
    return { locked: false, permission: false, editDays: null, request: null };
  }

  const settings = await queryOne(
    'select attendance_edit_days as "days" from settings where school_id = $1',
    [currentSchoolId()]
  );
  const editDays = settings?.days ?? 3;

  if (!isDateLocked(date, todayInLagos(), editDays)) {
    return { locked: false, permission: false, editDays, request: null };
  }

  const granted = await queryOne(
    `select id, expires_at as "expiresAt"
       from attendance_edit_requests
      where school_id = $1 and class_id = $2 and attendance_date = $3 and requested_by = $4
        and status = 'approved' and expires_at > now()
      order by decided_at desc
      limit 1`,
    [currentSchoolId(), classId, date, user.id]
  );

  if (granted) {
    return { locked: false, permission: true, editDays, request: { id: granted.id, status: 'approved', expiresAt: granted.expiresAt } };
  }

  const latest = await queryOne(
    `select id, status, reason, decision_note as "decisionNote", expires_at as "expiresAt"
       from attendance_edit_requests
      where school_id = $1 and class_id = $2 and attendance_date = $3 and requested_by = $4
      order by created_at desc
      limit 1`,
    [currentSchoolId(), classId, date, user.id]
  );

  return { locked: true, permission: false, editDays, request: latest || null };
}


const requestSchema = z.object({
  classId: z.string().uuid(),
  date: z.string().date(),
  reason: z.string().trim().min(5, 'Explain why this date needs to be changed (at least 5 characters).').max(500),
});

const decisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(300).default(''),
  hours: z.number().int().min(1).max(168).default(24),
});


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
  const isAdmin = req.user.role === 'admin' || req.user.role === 'academic_coordinator';

  const { rows } = await query(
    `select c.id, c.name, c.level
       from classes c
      where c.school_id = $1 and c.status = 'active'
        and ($2::boolean
             or c.class_teacher_id = $3
             or c.id in (select class_id from teacher_assignments
                          where school_id = $1 and teacher_id = $3 and status = 'active'))
      order by ${LEVEL_ORDER}, c.name`,
    [currentSchoolId(), isAdmin, req.user.id]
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
              on a.school_id = $3 and a.student_id = s.id
             and a.class_id = $1
             and a.attendance_date = $2
      where s.school_id = $3 and s.class_id = $1 and s.status = 'Active'
      order by s.full_name`,
    [classId, date, currentSchoolId()]
  );

  res.json({ data: rows, ...(await lockState(req.user, classId, date)) });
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

  if ((await lockState(req.user, input.classId, input.date)).locked) {
    throw httpError(403, 'This date is locked. Ask an administrator for permission to edit it (use "Request permission").');
  }

  const studentIds = input.records.map((record) => record.studentId);

  if (new Set(studentIds).size !== studentIds.length) {
    throw httpError(400, 'A student appears more than once.');
  }

  const inClass = await queryOne(
    `select count(*)::int as total
       from students
      where school_id = $1 and class_id = $2 and status = 'Active' and id = any($3)`,
    [currentSchoolId(), input.classId, studentIds]
  );

  if (inClass.total !== studentIds.length) {
    throw httpError(400, 'Some students are not active members of this class.');
  }

  const classRow = await queryOne('select name from classes where school_id = $1 and id = $2', [currentSchoolId(), input.classId]);

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  await transaction(async (client) => {
    // Attendance contributes to the published report; invalidate affected sheets.
    await client.query(
      `delete from report_card_verification_tokens
        where school_id = $1 and class_id = $2 and student_id = any($3::uuid[])`,
      [currentSchoolId(), input.classId, studentIds]
    );
    await client.query(
      `insert into attendance (school_id, student_id, class_id, attendance_date, status, marked_by)
       select $1::uuid, s.student_id, $3::uuid, $4::date, s.status, $5::uuid
         from unnest($2::uuid[], $6::text[]) as s(student_id, status)
       on conflict (school_id, student_id, attendance_date)
       do update set status = excluded.status,
                     class_id = excluded.class_id,
                     marked_by = excluded.marked_by,
                     updated_at = now()`,
      [currentSchoolId(), studentIds, input.classId, input.date, req.user.id, input.records.map((record) => record.status)]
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
              on a.school_id = $4 and a.student_id = s.id
             and a.class_id = $1
             and a.attendance_date between $2 and $3
      where s.school_id = $4 and s.class_id = $1 and s.status = 'Active'
      group by s.id
      order by s.full_name`,
    [classId, from, to, currentSchoolId()]
  );

  const days = await queryOne(
    `select count(distinct attendance_date)::int as total
       from attendance
      where school_id = $1 and class_id = $2 and attendance_date between $3 and $4`,
    [currentSchoolId(), classId, from, to]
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


// ---------------------------------------------------------------
// Permission to edit a locked date
// ---------------------------------------------------------------

// A teacher asks to change a locked date.
router.post('/requests', async (req, res) => {
  const input = requestSchema.parse(req.body);

  if (input.date > todayInLagos()) {
    throw httpError(400, 'You cannot take attendance for a future date.');
  }

  if (!(await canTakeAttendance(req.user, input.classId))) {
    throw httpError(403, 'You cannot take attendance for this class.');
  }

  const lock = await lockState(req.user, input.classId, input.date);

  if (!lock.locked) {
    throw httpError(400, lock.permission
      ? 'You already have permission to edit this date.'
      : 'This date is not locked. You can edit it now.');
  }

  if (lock.request?.status === 'pending') {
    throw httpError(409, 'You already asked for permission for this date. Please wait for the administrator.');
  }

  const classRow = await queryOne('select name from classes where school_id = $1 and id = $2', [currentSchoolId(), input.classId]);

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  const request = await queryOne(
    `insert into attendance_edit_requests (school_id, class_id, attendance_date, requested_by, reason)
     values ($1, $2, $3, $4, $5)
     returning id, status`,
    [currentSchoolId(), input.classId, input.date, req.user.id, input.reason]
  );

  await logActivity(req.user, 'Attendance edit requested', `${classRow.name}, ${input.date}. Reason: ${input.reason}`);

  res.status(201).json(request);
});


// Requests: administrators see everyone's, teachers see their own.
router.get('/requests', async (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : null;

  const { rows } = await query(
    `select r.id,
            r.class_id as "classId",
            c.name as "className",
            r.attendance_date::text as date,
            u.name as "requestedByName",
            r.reason,
            r.status,
            d.name as "decidedByName",
            r.decision_note as "decisionNote",
            r.expires_at as "expiresAt",
            r.decided_at as "decidedAt",
            r.created_at as "createdAt"
       from attendance_edit_requests r
       join classes c on c.id = r.class_id and c.school_id = r.school_id
       join users u on u.id = r.requested_by
       left join users d on d.id = r.decided_by
      where r.school_id = $1
        and ($2::boolean or r.requested_by = $3)
        and ($4::text is null or r.status = $4)
      order by (r.status = 'pending') desc, r.created_at desc
      limit 100`,
    [currentSchoolId(), req.user.role === 'admin', req.user.id, status]
  );

  res.json({ data: rows });
});


// An administrator approves (for a limited time) or rejects a request.
router.patch('/requests/:id', adminOnly, async (req, res) => {
  const input = decisionSchema.parse(req.body);
  const approving = input.decision === 'approve';

  const request = await queryOne(
    `select r.id, r.status, r.attendance_date::text as date, c.name as "className", u.name as "requestedByName"
       from attendance_edit_requests r
       join classes c on c.id = r.class_id and c.school_id = r.school_id
       join users u on u.id = r.requested_by
      where r.school_id = $1 and r.id = $2`,
    [currentSchoolId(), req.params.id]
  );

  if (!request) {
    throw httpError(404, 'Request not found.');
  }

  if (request.status !== 'pending') {
    throw httpError(409, `This request was already ${request.status}.`);
  }

  const updated = await queryOne(
    `update attendance_edit_requests
        set status = $3,
            decided_by = $4,
            decided_at = now(),
            decision_note = $5,
            expires_at = case when $6::boolean then now() + make_interval(hours => $7::int) else null end
      where school_id = $1 and id = $2 and status = 'pending'
      returning id`,
    [currentSchoolId(), request.id, approving ? 'approved' : 'rejected', req.user.id, input.note, approving, input.hours]
  );
  if (!updated) throw httpError(409, 'This request was already reviewed. Refresh the page and try again.');

  await logActivity(
    req.user,
    approving ? 'Attendance edit approved' : 'Attendance edit rejected',
    `${request.className}, ${request.date}, requested by ${request.requestedByName}${approving ? ` (open for ${input.hours} hour(s))` : ''}`
  );

  res.json({ status: approving ? 'approved' : 'rejected' });
});


  return router;
}

export default createAttendanceRouter();
