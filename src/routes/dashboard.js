import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { gradeForConfig, getLevelGradingConfig } from '../utils/gradingConfig.js';
import { loadAttention } from '../utils/insights.js';

const router = Router();
router.use(requireRole('admin', 'teacher'));

const GRADE_ORDER = ['A', 'B', 'C', 'D', 'E', 'F'];


/**
 * How many scores fall in each grade for the current session and term.
 * Teachers only count their own scores. Uses the grading scale configured for each school's section.
 */
async function loadGradeDistribution(schoolId, teacherId = null) {
  const params = teacherId ? [schoolId, teacherId] : [schoolId];

  const { rows } = await query(
    `select a.total, c.level, count(*)::int as count
       from assessments a
       join classes c on c.id = a.class_id and c.school_id = a.school_id
       join settings s
         on s.school_id = a.school_id
        and s.academic_year = a.academic_year
        and s.current_term = a.term
      where a.school_id = $1 ${teacherId ? 'and a.teacher_id = $2' : ''}
      group by a.total, c.level`,
    params
  );

  const counts = Object.fromEntries(GRADE_ORDER.map((grade) => [grade, 0]));
  const levels = [...new Set(rows.map((row) => row.level))];
  const configs = new Map(await Promise.all(levels.map(async (level) => [level, await getLevelGradingConfig(level)])));

  rows.forEach((row) => {
    const { grade } = gradeForConfig(row.total, configs.get(row.level));
    counts[grade] = (counts[grade] || 0) + row.count;
  });

  return Object.entries(counts).map(([grade, count]) => ({ grade, count }));
}


/**
 * Attendance metrics for the dashboard. Teachers are scoped to classes they
 * teach or are actively assigned to; administrators see the whole school.
 */
async function loadAttendanceInsights(schoolId, user) {
  const isTeacher = user.role === 'teacher';
  const classScope = isTeacher
    ? `and a.class_id in (
         select c.id
           from classes c
          where c.school_id = $1
            and c.status = 'active'
            and (c.class_teacher_id = $2 or exists (
              select 1
                from teacher_assignments ta
               where ta.school_id = c.school_id
                 and ta.class_id = c.id
                 and ta.teacher_id = $2
                 and ta.status = 'active'
            ))
       )`
    : '';
  const params = isTeacher ? [schoolId, user.id] : [schoolId];
  const [today, trend] = await Promise.all([
    queryOne(
      `select
         count(*) filter (where a.status = 'present')::int as present,
         count(*) filter (where a.status = 'late')::int as late,
         count(*) filter (where a.status = 'absent')::int as absent,
         count(*) filter (where a.status = 'excused')::int as excused,
         count(*)::int as marked
       from attendance a
      where a.school_id = $1
        and a.attendance_date = (now() at time zone 'Africa/Lagos')::date
        ${classScope}`,
      params
    ),
    query(
      `with days as (
         select generate_series(
           (now() at time zone 'Africa/Lagos')::date - 6,
           (now() at time zone 'Africa/Lagos')::date,
           interval '1 day'
         )::date as day
       )
       select days.day::text as date,
              count(a.student_id) filter (where a.status = 'present')::int as present,
              count(a.student_id) filter (where a.status = 'late')::int as late,
              count(a.student_id) filter (where a.status = 'absent')::int as absent
         from days
         left join attendance a
           on a.school_id = $1
          and a.attendance_date = days.day
          ${classScope}
        group by days.day
        order by days.day`,
      params
    ),
  ]);

  const present = Number(today?.present || 0);
  const late = Number(today?.late || 0);
  const absent = Number(today?.absent || 0);
  const denominator = present + late + absent;
  return {
    attendanceToday: {
      present,
      late,
      absent,
      excused: Number(today?.excused || 0),
      marked: Number(today?.marked || 0),
      rate: denominator ? Math.round(((present + late) / denominator) * 100) : null,
    },
    attendanceTrend: trend.rows.map(row => {
      const p = Number(row.present || 0);
      const l = Number(row.late || 0);
      const a = Number(row.absent || 0);
      const total = p + l + a;
      return {
        date: row.date,
        rate: total ? Math.round(((p + l) / total) * 100) : null,
      };
    }),
  };
}


async function loadDashboardSubscription(schoolId) {
  return queryOne(
    `select ss.status,
            ss.trial_started_at as "trialStartedAt",
            ss.trial_ends_at as "trialEndsAt",
            t.name as "tierName"
       from school_subscriptions ss
       join tiers t on t.id = ss.tier_id
      where ss.school_id = $1
      order by ss.created_at desc
      limit 1`,
    [schoolId]
  );
}


router.get('/', async (req, res) => {
  const isTeacher = req.user.role === 'teacher';
  const userId = req.user.id;
  const schoolId = req.user.schoolId;
  const subscriptionSummary = await loadDashboardSubscription(schoolId).catch((error) => {
    console.error('Could not load dashboard subscription summary:', error.message);
    return null;
  });
  const attendanceInsights = await loadAttendanceInsights(schoolId, req.user).catch((error) => {
    console.error('Could not load dashboard attendance insights:', error.message);
    return { attendanceToday: { present: 0, late: 0, absent: 0, excused: 0, marked: 0, rate: null }, attendanceTrend: [] };
  });

  // Recent score submissions (a teacher only sees their own)
  const { rows: recentAssessments } = await query(
    `select a.id,
            s.full_name as "studentName",
            c.name        as "className",
            sub.name      as "subjectName",
            a.total,
            a.updated_at  as "updatedAt"
       from assessments a
       join students s   on s.id = a.student_id and s.school_id = a.school_id
       join classes c    on c.id = a.class_id and c.school_id = a.school_id
       join subjects sub on sub.id = a.subject_id and sub.school_id = a.school_id
       where a.school_id = $1 ${isTeacher ? 'and a.teacher_id = $2' : ''}
      order by a.updated_at desc
      limit 6`,
    isTeacher ? [schoolId, userId] : [schoolId]
  );

  const { rows: recentActivities } = await query(
    `select user_name as "userName", action, details, created_at as "createdAt"
       from activity_logs
       where school_id = $1 ${isTeacher ? 'and user_id = $2' : ''}
      order by created_at desc
      limit 6`,
    isTeacher ? [schoolId, userId] : [schoolId]
  );

  // ---------- Teacher dashboard ----------
  if (isTeacher) {
    const stats = await queryOne(
      `select
         (select count(distinct class_id)   from teacher_assignments
           where school_id = $1 and teacher_id = $2 and status = 'active')::int as classes,
         (select count(distinct subject_id) from teacher_assignments
           where school_id = $1 and teacher_id = $2 and status = 'active')::int as subjects,
         (select count(*) from students
           where school_id = $1 and class_id in (select class_id from teacher_assignments
                               where school_id = $1 and teacher_id = $2 and status = 'active'))::int as students,
         (select count(*) from assessments where school_id = $1 and teacher_id = $2)::int as assessments`,
      [schoolId, userId]
    );

    const { rows: assignments } = await query(
      `select c.name as "className", s.name as "subjectName"
         from teacher_assignments ta
         join classes c  on c.id = ta.class_id and c.school_id = ta.school_id
         join subjects s on s.id = ta.subject_id and s.school_id = ta.school_id
        where ta.school_id = $1 and ta.teacher_id = $2 and ta.status = 'active'
        order by c.name, s.name`,
      [schoolId, userId]
    );

    return res.json({
      stats,
      assignments,
      gradeDistribution: await loadGradeDistribution(schoolId, userId),
      recentActivities,
      recentAssessments,
      subscription: subscriptionSummary,
      ...attendanceInsights,
    });
  }

  // ---------- Admin dashboard ----------
  const stats = await queryOne(
    `select
       (select count(*) from students where school_id = $1)::int as students,
       (select count(*) from school_memberships sm join users u on u.id = sm.user_id
         where sm.school_id = $1 and sm.role = 'teacher' and sm.status = 'active' and u.status = 'active')::int as teachers,
       (select count(*) from classes where school_id = $1)::int as classes,
       (select count(*) from subjects where school_id = $1)::int as subjects,
       (select count(*) from assessments where school_id = $1)::int as assessments`,
    [schoolId]
  );

  const { rows: studentsByLevel } = await query(
    `select ss.name as level, count(s.id)::int as count
       from school_sections ss
       left join classes c
              on c.school_id = ss.school_id and c.level = ss.name and c.status = 'active'
       left join students s
              on s.school_id = c.school_id and s.class_id = c.id
      where ss.school_id = $1 and ss.status = 'active'
      group by ss.id, ss.name, ss.sort_order
      order by ss.sort_order, ss.name`,
    [schoolId]
  );

  const { rows: studentsByGender } = await query(
    `select gender, count(*)::int as count
       from students
      where school_id = $1
      group by gender
      order by gender`,
    [schoolId]
  );

  const { rows: studentsByClass } = await query(
    `select c.id, c.name as "className", count(s.id)::int as count
       from classes c
       left join students s on s.school_id = c.school_id and s.class_id = c.id
      where c.school_id = $1 and c.status = 'active'
      group by c.id, c.name
      order by c.name`,
    [schoolId]
  );

  return res.json({
    stats,
    studentsByLevel,
    studentsByGender,
    studentsByClass,
    gradeDistribution: await loadGradeDistribution(schoolId),
    recentActivities,
    recentAssessments,
    subscription: subscriptionSummary,
    ...attendanceInsights,
    // Things that need an administrator. A problem here must never break the dashboard.
    attention: await loadAttention().catch((error) => {
      console.error('Could not load the attention summary:', error.message);

      return null;
    }),
  });
});


export default router;
