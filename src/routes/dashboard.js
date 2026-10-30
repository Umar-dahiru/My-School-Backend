import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { gradeFor } from '../utils/grading.js';
import { loadAttention } from '../utils/insights.js';

const router = Router();

const GRADE_ORDER = ['A', 'B', 'C', 'D', 'E', 'F'];


/**
 * How many scores fall in each grade for the current session and term.
 * Teachers only count their own scores. Uses the grading scale in
 * utils/grading.js, so changing the scale there changes this chart too.
 */
async function loadGradeDistribution(teacherId = null) {
  const params = teacherId ? [teacherId] : [];

  const { rows } = await query(
    `select a.total, sh.grading_snapshot as "gradingSnapshot", count(*)::int as count
       from assessments a
       join settings s
         on s.academic_year = a.academic_year
        and s.current_term = a.term
       left join assessment_sheets sh
         on sh.class_id = a.class_id and sh.subject_id = a.subject_id
        and sh.academic_year = a.academic_year and sh.term = a.term
      ${teacherId ? 'where a.teacher_id = $1' : ''}
      group by a.total, sh.grading_snapshot`,
    params
  );

  const counts = Object.fromEntries(GRADE_ORDER.map((grade) => [grade, 0]));

  rows.forEach((row) => {
    const { grade } = gradeFor(row.total, row.gradingSnapshot || null);

    counts[grade] = (counts[grade] || 0) + row.count;
  });

  return Object.entries(counts).map(([grade, count]) => ({ grade, count }));
}


router.get('/', async (req, res) => {
  const isTeacher = req.user.role === 'teacher';
  const userId = req.user.id;

  // Recent score submissions (a teacher only sees their own)
  const { rows: recentAssessments } = await query(
    `select a.id,
            s.full_name as "studentName",
            c.name        as "className",
            sub.name      as "subjectName",
            a.total,
            a.updated_at  as "updatedAt"
       from assessments a
       join students s   on s.id = a.student_id
       join classes c    on c.id = a.class_id
       join subjects sub on sub.id = a.subject_id
       ${isTeacher ? 'where a.teacher_id = $1' : ''}
      order by a.updated_at desc
      limit 6`,
    isTeacher ? [userId] : []
  );

  const { rows: recentActivities } = await query(
    `select user_name as "userName", action, details, created_at as "createdAt"
       from activity_logs
       ${isTeacher ? 'where user_id = $1' : ''}
      order by created_at desc
      limit 6`,
    isTeacher ? [userId] : []
  );

  // ---------- Teacher dashboard ----------
  if (isTeacher) {
    const stats = await queryOne(
      `select
         (select count(distinct class_id)   from teacher_assignments
           where teacher_id = $1 and status = 'active')::int as classes,
         (select count(distinct subject_id) from teacher_assignments
           where teacher_id = $1 and status = 'active')::int as subjects,
         (select count(*) from students
           where class_id in (select class_id from teacher_assignments
                               where teacher_id = $1 and status = 'active'))::int as students,
         (select count(*) from assessments where teacher_id = $1)::int as assessments`,
      [userId]
    );

    const { rows: assignments } = await query(
      `select c.name as "className", s.name as "subjectName"
         from teacher_assignments ta
         join classes c  on c.id = ta.class_id
         join subjects s on s.id = ta.subject_id
        where ta.teacher_id = $1 and ta.status = 'active'
        order by c.name, s.name`,
      [userId]
    );

    return res.json({
      stats,
      assignments,
      gradeDistribution: await loadGradeDistribution(userId),
      recentActivities,
      recentAssessments,
    });
  }

  // ---------- Admin dashboard ----------
  const stats = await queryOne(
    `select
       (select count(*) from students)::int                     as students,
       (select count(*) from users where role = 'teacher')::int as teachers,
       (select count(*) from classes)::int                      as classes,
       (select count(*) from subjects)::int                     as subjects,
       (select count(*) from assessments)::int                  as assessments`
  );

  const { rows: studentsByLevel } = await query(
    `select c.level, count(s.id)::int as count
       from classes c
       left join students s on s.class_id = c.id
      group by c.level
      order by array_position(array['Nursery', 'Primary', 'JSS', 'SSS'], c.level)`
  );

  const { rows: studentsByGender } = await query(
    `select gender, count(*)::int as count
       from students
      group by gender
      order by gender`
  );

  return res.json({
    stats,
    studentsByLevel,
    studentsByGender,
    gradeDistribution: await loadGradeDistribution(),
    recentActivities,
    recentAssessments,
    // Things that need an administrator. A problem here must never break the dashboard.
    attention: await loadAttention().catch((error) => {
      console.error('Could not load the attention summary:', error.message);

      return null;
    }),
  });
});


export default router;
