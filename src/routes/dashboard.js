import { Router } from 'express';
import { query, queryOne } from '../db.js';

const router = Router();


router.get('/', async (req, res) => {
  const isTeacher = req.user.role === 'teacher';
  const userId = req.user.id;

  // Recent score submissions (a teacher only sees their own)
  const { rows: recentAssessments } = await query(
    `select a.id,
            concat_ws(' ', s.first_name, s.last_name) as "studentName",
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

    return res.json({ stats, assignments, recentActivities, recentAssessments });
  }

  // ---------- Admin dashboard ----------
  const stats = await queryOne(
    `select
       (select count(*) from students)::int               as students,
       (select count(*) from users where role = 'teacher')::int as teachers,
       (select count(*) from classes)::int                as classes,
       (select count(*) from subjects)::int               as subjects,
       (select count(*) from assessments)::int            as assessments`
  );

  const { rows: studentsByLevel } = await query(
    `select c.level, count(s.id)::int as count
       from classes c
       left join students s on s.class_id = c.id
      group by c.level
      order by array_position(array['Nursery', 'Primary', 'JSS', 'SSS'], c.level)`
  );

  return res.json({ stats, studentsByLevel, recentActivities, recentAssessments });
});


export default router;
