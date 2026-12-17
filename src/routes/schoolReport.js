import { Router } from 'express';
import { requireFeature as defaultRequireFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { z } from 'zod';
import { query, queryOne, currentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { gradeFor } from '../utils/grading.js';
import { streamSchoolReportPdf } from '../utils/schoolReportPdf.js';

export function createSchoolReportRouter(dependencies = {}) {
  const { requireFeature = defaultRequireFeature } = dependencies;
  const router = Router();

  // This optional module is available only with an active school subscription.
  router.use(requireFeature(FEATURE_KEYS.SCHOOL_ANALYTICS));

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}

const periodSchema = z.object({
  year: z.string().min(4),
  term: z.enum(['First Term', 'Second Term', 'Third Term']),
});

const LEVEL_ORDER = `coalesce((select ss.sort_order from school_sections ss where ss.school_id = c.school_id and ss.name = c.level), 9999)`;


// The whole-school summary report as a PDF (admin dashboard download).
router.get('/pdf', adminOnly, async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);

  const school = await queryOne(
    `select school_name as "schoolName", short_name as "shortName", address, principal, logo
       from settings
      where school_id = $1`,
    [currentSchoolId()]
  );

  const overview = await queryOne(
    `select (select count(*) from students where school_id = $1 and status = 'Active')::int as students,
            (select count(*) from school_memberships sm join users u on u.id = sm.user_id
              where sm.school_id = $1 and sm.role = 'teacher' and sm.status = 'active' and u.status = 'active')::int as teachers,
            (select count(*) from classes where school_id = $1 and status = 'active')::int as classes,
            (select count(*) from subjects where school_id = $1 and status = 'active')::int as subjects`,
    [currentSchoolId()]
  );

  const { rows: byLevel } = await query(
    `select c.level,
            count(*) filter (where s.gender = 'Male')::int   as boys,
            count(*) filter (where s.gender = 'Female')::int as girls,
            count(*)::int                                    as total
       from students s
       join classes c on c.id = s.class_id and c.school_id = s.school_id
      where s.school_id = $1 and s.status = 'Active'
      group by c.level
      order by ${LEVEL_ORDER}`,
    [currentSchoolId()]
  );

  const { rows: byClass } = await query(
    `select c.name as "className",
            coalesce(tp.display_name, u.name) as "classTeacher",
            count(s.id) filter (where s.gender = 'Male')::int   as boys,
            count(s.id) filter (where s.gender = 'Female')::int as girls,
            count(s.id)::int                                    as total
       from classes c
       left join school_teacher_profiles tp on tp.school_id = c.school_id and tp.user_id = c.class_teacher_id
       left join users u on u.id = c.class_teacher_id
       left join students s on s.school_id = c.school_id and s.class_id = c.id and s.status = 'Active'
      where c.school_id = $1 and c.status = 'active'
      group by c.id, tp.display_name, u.name
      order by ${LEVEL_ORDER}, c.name`,
    [currentSchoolId()]
  );

  // Grade distribution uses the grading scale in utils/grading.js
  const { rows: totals } = await query(
    `select total, count(*)::int as count
       from assessments
      where school_id = $1 and academic_year = $2 and term = $3
      group by total`,
    [currentSchoolId(), year, term]
  );

  const counts = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].map((grade) => [grade, 0]));

  totals.forEach((row) => {
    const { grade } = gradeFor(row.total);

    counts[grade] = (counts[grade] || 0) + row.count;
  });

  const grades = Object.entries(counts).map(([grade, count]) => ({ grade, count }));

  const { rows: classAverages } = await query(
    `select c.name as "className",
            count(distinct a.student_id)::int as students,
            round(avg(a.total), 1)::float     as average
       from assessments a
       join classes c on c.id = a.class_id and c.school_id = a.school_id
      where a.school_id = $1 and a.academic_year = $2 and a.term = $3
      group by c.id
      order by ${LEVEL_ORDER}, c.name`,
    [currentSchoolId(), year, term]
  );

  const { rows: subjectAverages } = await query(
    `select sub.name as "subjectName",
            count(*)::int                  as records,
            round(avg(a.total), 1)::float  as average
       from assessments a
       join subjects sub on sub.id = a.subject_id and sub.school_id = a.school_id
      where a.school_id = $1 and a.academic_year = $2 and a.term = $3
      group by sub.id
      order by average desc`,
    [currentSchoolId(), year, term]
  );

  const { rows: attendanceRows } = await query(
    `select c.name as "className",
            count(distinct a.attendance_date)::int as days,
            count(*) filter (where a.status in ('present', 'late'))::int            as attended,
            count(*) filter (where a.status in ('present', 'late', 'absent'))::int  as counted
       from attendance a
       join classes c on c.id = a.class_id and c.school_id = a.school_id
      where a.school_id = $1 and a.attendance_date >= current_date - 30
      group by c.id
      order by ${LEVEL_ORDER}, c.name`,
    [currentSchoolId()]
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


  return router;
}

export default createSchoolReportRouter();
