import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { logActivity } from '../utils/activity.js';
import { gradeFor } from '../utils/grading.js';
import { streamSchoolReportPdf } from '../utils/schoolReportPdf.js';

const router = Router();

const periodSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
});

const LEVEL_ORDER = `array_position(array['Nursery', 'Primary', 'JSS', 'SSS'], c.level)`;


// The whole-school summary report as a PDF (admin dashboard download).
router.get('/pdf', adminOnly, async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  const school = await queryOne(
    `select school_name as "schoolName", short_name as "shortName", address, principal, logo
       from settings`
  );

  const overview = await queryOne(
    `select (select count(*) from students where status = 'Active')::int as students,
            (select count(*) from users where role = 'teacher' and status = 'active')::int as teachers,
            (select count(*) from classes where status = 'active')::int as classes,
            (select count(*) from subjects where status = 'active')::int as subjects`
  );

  const { rows: byLevel } = await query(
    `select c.level,
            count(*) filter (where s.gender = 'Male')::int   as boys,
            count(*) filter (where s.gender = 'Female')::int as girls,
            count(*)::int                                    as total
       from students s
       join classes c on c.id = s.class_id
      where s.status = 'Active'
      group by c.level
      order by ${LEVEL_ORDER}`
  );

  const { rows: byClass } = await query(
    `select c.name as "className",
            u.name as "classTeacher",
            count(s.id) filter (where s.gender = 'Male')::int   as boys,
            count(s.id) filter (where s.gender = 'Female')::int as girls,
            count(s.id)::int                                    as total
       from classes c
       left join users u on u.id = c.class_teacher_id
       left join students s on s.class_id = c.id and s.status = 'Active'
      where c.status = 'active'
      group by c.id, u.name
      order by ${LEVEL_ORDER}, c.name`
  );

  // Grade distribution uses the grading scale in utils/grading.js
  const { rows: totals } = await query(
    `select a.total, sh.grading_snapshot as "gradingSnapshot", count(*)::int as count
       from assessments a
       left join assessment_sheets sh
         on sh.class_id = a.class_id and sh.subject_id = a.subject_id
        and sh.academic_year = a.academic_year and sh.term = a.term
      where a.academic_year = $1 and a.term = $2
      group by a.total, sh.grading_snapshot`,
    [year, term]
  );

  const counts = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].map((grade) => [grade, 0]));

  totals.forEach((row) => {
    const { grade } = gradeFor(row.total, row.gradingSnapshot || null);

    counts[grade] = (counts[grade] || 0) + row.count;
  });

  const grades = Object.entries(counts).map(([grade, count]) => ({ grade, count }));

  const { rows: classAverages } = await query(
    `select c.name as "className",
            count(distinct a.student_id)::int as students,
            round(avg(a.total), 1)::float     as average
       from assessments a
       join classes c on c.id = a.class_id
      where a.academic_year = $1 and a.term = $2
      group by c.id
      order by ${LEVEL_ORDER}, c.name`,
    [year, term]
  );

  const { rows: subjectAverages } = await query(
    `select sub.name as "subjectName",
            count(*)::int                  as records,
            round(avg(a.total), 1)::float  as average
       from assessments a
       join subjects sub on sub.id = a.subject_id
      where a.academic_year = $1 and a.term = $2
      group by sub.id
      order by average desc`,
    [year, term]
  );

  const { rows: attendanceRows } = await query(
    `select c.name as "className",
            count(distinct a.attendance_date)::int as days,
            count(*) filter (where a.status in ('present', 'late'))::int            as attended,
            count(*) filter (where a.status in ('present', 'late', 'absent'))::int  as counted
       from attendance a
       join classes c on c.id = a.class_id
      where a.attendance_date >= current_date - 30
      group by c.id
      order by ${LEVEL_ORDER}, c.name`
  );

  const attendance = attendanceRows.map((row) => ({
    className: row.className,
    days: row.days,
    rate: row.counted > 0 ? Math.round((row.attended / row.counted) * 100) : null,
  }));

  await logActivity(req.user, 'School report downloaded', `${term} ${year}`);

  streamSchoolReportPdf(res, {
    school,
    year,
    term,
    data: { overview, byLevel, byClass, grades, classAverages, subjectAverages, attendance },
  });
});


export default router;
