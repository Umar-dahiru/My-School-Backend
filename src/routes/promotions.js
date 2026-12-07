import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction, currentTenantId } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { approvedOnly } from '../utils/approval.js';
import { recommend, sessionDates } from '../utils/promotionRule.js';

const router = Router();

function currentSchoolId() {
  const schoolId = currentTenantId();
  if (!schoolId) throw httpError(401, 'School context is required.');
  return schoolId;
}

// Only administrators can promote or graduate students.
router.use(adminOnly);


// ---------------------------------------------------------------
// Rules for each level
//
// Every level ends with its own graduation:
//   Nursery 3  -> graduates, then joins Primary 1
//   Primary 6  -> graduates, then joins JSS 1
//   JSS 3      -> graduates, then joins SSS 1
//   SSS 3      -> graduates and leaves the school
//
// Inside a level (for example Primary 3 to Primary 4) students are promoted.
// ---------------------------------------------------------------
const LEVEL_RULES = {
  Nursery: { finalClass: /^Nursery 3$/, nextLevel: 'Primary', label: 'Nursery graduation' },
  Primary: { finalClass: /^Primary 6[A-Z]$/, nextLevel: 'JSS', label: 'Primary school graduation' },
  JSS: { finalClass: /^JSS 3[A-Z]$/, nextLevel: 'SSS', label: 'Junior secondary (JSS) graduation' },
  SSS: { finalClass: /^SSS 3[A-Z]$/, nextLevel: null, label: 'Senior secondary (SSS) graduation' },
};


/**
 * Tell whether a class is the last class of its level, and where graduates go next.
 */
function levelExit(classRow) {
  const rule = LEVEL_RULES[classRow.level];

  return {
    isExit: Boolean(rule && rule.finalClass.test(classRow.name)),
    nextLevel: rule ? rule.nextLevel : null,
    label: rule ? rule.label : '',
  };
}


/**
 * Suggest the class a group should move to, keeping the section letter.
 *   Nursery 1 -> Nursery 2        Nursery 3 -> Primary 1A
 *   Primary 3A -> Primary 4A      Primary 6A -> JSS 1A
 *   JSS 3B -> SSS 1B              SSS 3A -> nothing (leaves school)
 * Returns null when there is no automatic suggestion.
 */
function suggestNextClassName(name) {
  const nursery = name.match(/^Nursery (\d)$/);

  if (nursery) {
    const year = Number(nursery[1]);

    return year < 3 ? `Nursery ${year + 1}` : 'Primary 1A';
  }

  const match = name.match(/^(Primary|JSS|SSS) (\d)([A-Z])$/);

  if (!match) {
    return null;
  }

  const [, level, yearText, section] = match;
  const year = Number(yearText);
  const lastYear = { Primary: 6, JSS: 3, SSS: 3 }[level];

  if (year < lastYear) return `${level} ${year + 1}${section}`;
  if (level === 'Primary') return `JSS 1${section}`;
  if (level === 'JSS') return `SSS 1${section}`;

  return null;
}


// ---------------------------------------------------------------
// Validation
// ---------------------------------------------------------------
const studentIdsSchema = z
  .array(z.string().uuid())
  .min(1, 'Select at least one student')
  .max(500);

const promoteSchema = z.object({
  fromClassId: z.string().uuid(),
  toClassId: z.string().uuid(),
  studentIds: studentIdsSchema,
  academicYear: z.string().min(4).optional(),
});

// Each student can go to a different class (so sections can be regrouped),
// or leave the school (toClassId is null).
const graduateSchema = z.object({
  fromClassId: z.string().uuid(),
  items: z
    .array(
      z.object({
        studentId: z.string().uuid(),
        toClassId: z.string().uuid().nullable(),
      })
    )
    .min(1, 'Select at least one student')
    .max(500),
  academicYear: z.string().min(4).optional(),
});


// ---------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------
async function sessionYear(override) {
  if (override) {
    return override;
  }

  const settings = await queryOne('select academic_year from settings where school_id = $1', [currentSchoolId()]);

  return settings.academic_year;
}


/**
 * Lock the chosen students and make sure every one is an active member of the class.
 * Locking stops two administrators from moving the same students at the same time.
 */
async function lockActiveMembers(client, classId, studentIds) {
  const { rows } = await client.query(
    `select id
       from students
      where school_id = $1 and class_id = $2
        and status = 'Active'
        and id = any($3)
        for update`,
    [currentSchoolId(), classId, studentIds]
  );

  if (rows.length !== studentIds.length) {
    throw httpError(400, 'Some students are not active members of that class. Reload the page and try again.');
  }
}


// ---------------------------------------------------------------
// Routes
// ---------------------------------------------------------------

// Active students of a class, the level rules, and the suggested next class.
router.get('/classes/:classId', async (req, res) => {
  const classRow = await queryOne(
    'select id, name, level from classes where school_id = $1 and id = $2',
    [currentSchoolId(), req.params.classId]
  );

  if (!classRow) {
    throw httpError(404, 'Class not found.');
  }

  const { rows: students } = await query(
    `select id,
            admission_no as "admissionNo",
            full_name as name,
            gender
       from students
      where school_id = $1 and class_id = $2 and status = 'Active'
      order by full_name`,
    [currentSchoolId(), classRow.id]
  );

  const suggestedName = suggestNextClassName(classRow.name);

  const suggestedClass = suggestedName
    ? await queryOne('select id, name from classes where school_id = $1 and name = $2', [currentSchoolId(), suggestedName])
    : null;

  // ----- Recommendation: average of the session's approved results, plus attendance -----
  const rules = await queryOne(
    `select academic_year as year,
            require_approval as "requireApproval",
            promotion_pass_mark as "passMark",
            promotion_min_attendance as "minAttendance"
       from settings
      where school_id = $1`,
    [currentSchoolId()]
  );

  const year = typeof req.query.year === 'string' && /^\d{4}\/\d{4}$/.test(req.query.year)
    ? req.query.year
    : rules.year;

  const studentIds = students.map((student) => student.id);

  const { rows: averages } = await query(
    `select a.student_id as "studentId",
            round(avg(a.total)::numeric, 1)::float as average,
            count(*)::int as subjects
       from assessments a
      where a.school_id = $1 and a.student_id = any($2)
        and a.academic_year = $3
        and ${approvedOnly('a', '$4')}
      group by a.student_id`,
    [currentSchoolId(), studentIds, year, rules.requireApproval]
  );

  const dates = sessionDates(year);

  const { rows: attendance } = dates
    ? (await query(
        `select student_id as "studentId",
                count(*) filter (where status in ('present', 'late'))::int as attended,
                count(*) filter (where status in ('present', 'late', 'absent'))::int as counted
           from attendance
          where school_id = $1 and student_id = any($2)
            and attendance_date between $3::date and $4::date
          group by student_id`,
        [currentSchoolId(), studentIds, dates.from, dates.to]
      ))
    : { rows: [] };

  const averageOf = new Map(averages.map((row) => [row.studentId, row]));
  const attendanceOf = new Map(attendance.map((row) => [row.studentId, row]));

  const withAdvice = students.map((student) => {
    const result = averageOf.get(student.id);
    const days = attendanceOf.get(student.id);
    const rate = days && days.counted > 0 ? Math.round((days.attended / days.counted) * 100) : null;

    return {
      ...student,
      average: result ? result.average : null,
      subjects: result ? result.subjects : 0,
      attendanceRate: rate,
      ...recommend({
        average: result ? result.average : null,
        attendanceRate: rate,
        passMark: rules.passMark,
        minAttendance: rules.minAttendance,
      }),
    };
  });

  res.json({
    class: classRow,
    exit: levelExit(classRow),
    suggestedClass: suggestedClass || null,
    students: withAdvice,
    rule: { year, passMark: rules.passMark, minAttendance: rules.minAttendance, approvedOnly: rules.requireApproval },
  });
});


// Promote students inside a level (for example Primary 3A to Primary 4A).
// Students who repeat a class are simply left out.
router.post('/promote', async (req, res) => {
  const input = promoteSchema.parse(req.body);

  if (input.fromClassId === input.toClassId) {
    throw httpError(400, 'Choose a different class to promote to.');
  }

  const { rows } = await query(
    'select id, name, level, status from classes where school_id = $1 and id = any($2)',
    [currentSchoolId(), [input.fromClassId, input.toClassId]]
  );

  const fromClass = rows.find((row) => row.id === input.fromClassId);
  const toClass = rows.find((row) => row.id === input.toClassId);

  if (!fromClass || !toClass) {
    throw httpError(404, 'Class not found.');
  }

  if (levelExit(fromClass).isExit) {
    throw httpError(400, `${fromClass.name} is the final class of ${fromClass.level}. Use graduation for this class.`);
  }

  if (toClass.level !== fromClass.level) {
    throw httpError(400, `Choose a ${fromClass.level} class. Moving to the next level happens at graduation.`);
  }

  if (toClass.status !== 'active') {
    throw httpError(409, 'The class you are promoting to is inactive.');
  }

  const year = await sessionYear(input.academicYear);
  const studentIds = [...new Set(input.studentIds)];

  await transaction(async (client) => {
    await lockActiveMembers(client, fromClass.id, studentIds);
    const { rows: activeMembers } = await client.query(
      `select id from students where school_id = $1 and class_id = $2 and status = 'Active' for update`,
      [currentSchoolId(), fromClass.id]
    );
    const selected = new Set(studentIds);
    const repeatIds = activeMembers.map((student) => student.id).filter((id) => !selected.has(id));

    // Remember which class each student was in for this session.
    await client.query(
      `insert into student_class_history
              (school_id, student_id, class_id, academic_year, action, to_class_id, changed_by)
       select $1::uuid, unnest($2::uuid[]), $3::uuid, $4::text, 'Promoted', $5::uuid, $6::uuid`,
      [currentSchoolId(), studentIds, fromClass.id, year, toClass.id, req.user.id]
    );

    await client.query(
      'update students set class_id = $1 where school_id = $2 and id = any($3)',
      [toClass.id, currentSchoolId(), studentIds]
    );

    if (repeatIds.length > 0) {
      await client.query(
        `insert into student_class_history
                (school_id, student_id, class_id, academic_year, action, to_class_id, changed_by)
         select $1::uuid, unnest($2::uuid[]), $3::uuid, $4::text, 'Repeated', null, $5::uuid`,
        [currentSchoolId(), repeatIds, fromClass.id, year, req.user.id]
      );
    }

    await logActivity(
      req.user,
      'Students promoted',
      `${fromClass.name} to ${toClass.name}: ${studentIds.length} student(s), ${year}`,
      client
    );
  });

  res.json({ moved: studentIds.length });
});


// Graduate the final class of a level.
// Each student either joins a class in the next level or leaves the school.
// Records and scores are always kept.
router.post('/graduate-level', async (req, res) => {
  const input = graduateSchema.parse(req.body);

  const fromClass = await queryOne(
    'select id, name, level from classes where school_id = $1 and id = $2',
    [currentSchoolId(), input.fromClassId]
  );

  if (!fromClass) {
    throw httpError(404, 'Class not found.');
  }

  const exit = levelExit(fromClass);

  if (!exit.isExit) {
    throw httpError(400, `${fromClass.name} is not the final class of ${fromClass.level}. Use promotion instead.`);
  }

  const studentIds = input.items.map((item) => item.studentId);

  if (new Set(studentIds).size !== studentIds.length) {
    throw httpError(400, 'A student appears more than once.');
  }

  // Check the destination classes belong to the next level.
  const targetIds = [...new Set(input.items.map((item) => item.toClassId).filter(Boolean))];

  if (targetIds.length > 0) {
    if (!exit.nextLevel) {
      throw httpError(400, 'Students from the final class of the school can only graduate and leave.');
    }

    const { rows: targets } = await query(
      'select id, name, level, status from classes where school_id = $1 and id = any($2)',
      [currentSchoolId(), targetIds]
    );

    if (targets.length !== targetIds.length) {
      throw httpError(404, 'A destination class does not exist.');
    }

    for (const target of targets) {
      if (target.level !== exit.nextLevel) {
        throw httpError(400, `${target.name} is not a ${exit.nextLevel} class.`);
      }

      if (target.status !== 'active') {
        throw httpError(409, `${target.name} is inactive.`);
      }
    }
  }

  const year = await sessionYear(input.academicYear);
  const destinations = input.items.map((item) => item.toClassId);
  const leavers = input.items.filter((item) => !item.toClassId).map((item) => item.studentId);
  const movers = input.items.length - leavers.length;

  await transaction(async (client) => {
    await lockActiveMembers(client, fromClass.id, studentIds);
    const { rows: activeMembers } = await client.query(
      `select id from students where school_id = $1 and class_id = $2 and status = 'Active' for update`,
      [currentSchoolId(), fromClass.id]
    );
    const selected = new Set(studentIds);
    const repeatIds = activeMembers.map((student) => student.id).filter((id) => !selected.has(id));

    // History: one row per selected student with where they went (empty = left school).
    await client.query(
      `insert into student_class_history
              (school_id, student_id, class_id, academic_year, action, to_class_id, changed_by)
       select $1::uuid, s.student_id, $4::uuid, $5::text, 'Graduated', s.to_class_id, $6::uuid
         from unnest($2::uuid[], $3::uuid[]) as s(student_id, to_class_id)`,
      [currentSchoolId(), studentIds, destinations, fromClass.id, year, req.user.id]
    );

    // Students continuing in the school join their new class.
    await client.query(
      `update students
          set class_id = x.to_class_id
         from unnest($1::uuid[], $2::uuid[]) as x(student_id, to_class_id)
        where students.school_id = $3 and students.id = x.student_id
          and x.to_class_id is not null`,
      [studentIds, destinations, currentSchoolId()]
    );

    // Students leaving the school are marked Graduated.
    if (leavers.length > 0) {
      await client.query(
        `update students set status = 'Graduated' where school_id = $1 and id = any($2)`,
        [currentSchoolId(), leavers]
      );
    }

    if (repeatIds.length > 0) {
      await client.query(
        `insert into student_class_history
                (school_id, student_id, class_id, academic_year, action, to_class_id, changed_by)
         select $1::uuid, unnest($2::uuid[]), $3::uuid, $4::text, 'Repeated', null, $5::uuid`,
        [currentSchoolId(), repeatIds, fromClass.id, year, req.user.id]
      );
    }

    await logActivity(
      req.user,
      'Students graduated',
      `${fromClass.name} (${exit.label}): ${movers} moved up, ${leavers.length} left school, ${year}`,
      client
    );
  });

  res.json({ moved: movers, left: leavers.length });
});


export default router;
