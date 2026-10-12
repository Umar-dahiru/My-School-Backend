import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canTeach } from '../utils/access.js';
import { gradeFor } from '../utils/grading.js';
import { SqlFilter, getPagination } from '../utils/filters.js';

const router = Router();


// ---------------------------------------------------------------
// Validation: CA scores 0-20, exam 0-40, whole numbers only.
// The total is calculated by the database, never sent by the client.
// ---------------------------------------------------------------
const termSchema = z.enum(['First Term', 'Second Term', 'Third Term']);

function scoreSchema(max) {
  return z
    .number({ invalid_type_error: 'Must be a number' })
    .int('Whole numbers only')
    .min(0)
    .max(max, `Maximum is ${max}`);
}

const bulkSchema = z.object({
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  year: z.string().min(4),
  term: termSchema,
  records: z
    .array(
      z.object({
        studentId: z.string().uuid(),
        ca1: scoreSchema(20),
        ca2: scoreSchema(20),
        ca3: scoreSchema(20),
        exam: scoreSchema(40),
      })
    )
    .min(1)
    .max(500),
});

const sheetSchema = z.object({
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  year: z.string(),
  term: termSchema,
});


function withGrade(row) {
  return { ...row, ...gradeFor(row.total) };
}


// Teachers may only see scores for class + subject pairs assigned to them.
function limitToTeacher(filter, user) {
  if (user.role !== 'teacher') {
    return;
  }

  filter.add(
    `exists (
       select 1 from teacher_assignments ta
        where ta.teacher_id = ?
          and ta.class_id = a.class_id
          and ta.subject_id = a.subject_id
          and ta.status = 'active'
     )`,
    user.id
  );
}


// ---------------------------------------------------------------
// Browse saved assessments
// ---------------------------------------------------------------
router.get('/', async (req, res) => {
  const { page, limit, offset } = getPagination(req);
  const { year, term, classId, subjectId, teacherId } = req.query;
  const filter = new SqlFilter();

  limitToTeacher(filter, req.user);

  if (year) filter.add('a.academic_year = ?', year);
  if (term) filter.add('a.term = ?', term);
  if (classId) filter.add('a.class_id = ?', classId);
  if (subjectId) filter.add('a.subject_id = ?', subjectId);
  if (teacherId && req.user.role === 'admin') filter.add('a.teacher_id = ?', teacherId);

  const fromClause = `
    from assessments a
    join students s   on s.id = a.student_id
    join classes c    on c.id = a.class_id
    join subjects sub on sub.id = a.subject_id
    left join users t on t.id = a.teacher_id
    ${filter.where}
  `;

  const count = await queryOne(`select count(*)::int as total ${fromClause}`, filter.params);

  const { rows } = await query(
    `select a.id,
            a.student_id                       as "studentId",
            concat_ws(' ', s.first_name, s.last_name) as "studentName",
            s.admission_no                     as "admissionNo",
            c.name                             as "className",
            sub.name                           as "subjectName",
            t.name                             as "teacherName",
            a.academic_year                    as "year",
            a.term,
            a.ca1, a.ca2, a.ca3, a.exam, a.total,
            a.updated_at                       as "updatedAt"
       ${fromClause}
      order by a.updated_at desc
      limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows.map(withGrade), total: count.total, page, limit });
});


// ---------------------------------------------------------------
// Score sheet: every active student in the class, with any saved scores
// ---------------------------------------------------------------
router.get('/sheet', async (req, res) => {
  const { classId, subjectId, year, term } = sheetSchema.parse(req.query);

  if (!(await canTeach(req.user, classId, subjectId))) {
    throw httpError(403, 'You can only open sheets for your assigned classes and subjects.');
  }

  const { rows } = await query(
    `select s.id as "studentId",
            concat_ws(' ', s.first_name, s.middle_name, s.last_name) as name,
            s.admission_no as "admissionNo",
            a.ca1, a.ca2, a.ca3, a.exam, a.total
       from students s
       left join assessments a
              on a.student_id = s.id
             and a.subject_id = $2
             and a.academic_year = $3
             and a.term = $4
      where s.class_id = $1
        and s.status = 'Active'
      order by s.last_name, s.first_name`,
    [classId, subjectId, year, term]
  );

  const data = rows.map((row) => (row.total == null ? row : withGrade(row)));

  res.json({ data });
});


// ---------------------------------------------------------------
// Save scores for a whole class at once.
// Saving the same student/subject/term/year again updates the old record,
// so duplicates are impossible.
// ---------------------------------------------------------------
router.put('/bulk', async (req, res) => {
  const input = bulkSchema.parse(req.body);

  if (!(await canTeach(req.user, input.classId, input.subjectId))) {
    throw httpError(403, 'You can only record scores for your assigned classes and subjects.');
  }

  const studentIds = input.records.map((record) => record.studentId);

  if (new Set(studentIds).size !== studentIds.length) {
    throw httpError(400, 'A student appears more than once.');
  }

  const inClass = await queryOne(
    'select count(*)::int as total from students where class_id = $1 and id = any($2)',
    [input.classId, studentIds]
  );

  if (inClass.total !== studentIds.length) {
    throw httpError(400, 'Some students do not belong to the selected class.');
  }

  const subject = await queryOne('select name from subjects where id = $1', [input.subjectId]);
  const classRow = await queryOne('select name from classes where id = $1', [input.classId]);

  if (!subject || !classRow) {
    throw httpError(404, 'Class or subject not found.');
  }

  // Record who is responsible for the scores.
  let teacherId = req.user.id;

  if (req.user.role === 'admin') {
    const assigned = await queryOne(
      `select teacher_id from teacher_assignments
        where class_id = $1 and subject_id = $2 and status = 'active'
        limit 1`,
      [input.classId, input.subjectId]
    );

    teacherId = assigned?.teacher_id || req.user.id;
  }

  const result = await transaction(async (client) => {
    let created = 0;
    let updated = 0;

    for (const record of input.records) {
      const saved = await client.query(
        `insert into assessments (
           student_id, class_id, subject_id, teacher_id,
           academic_year, term, ca1, ca2, ca3, exam
         )
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (student_id, subject_id, term, academic_year)
         do update set
           ca1 = excluded.ca1,
           ca2 = excluded.ca2,
           ca3 = excluded.ca3,
           exam = excluded.exam,
           class_id = excluded.class_id,
           teacher_id = excluded.teacher_id,
           updated_at = now()
         returning (xmax = 0) as inserted`,
        [
          record.studentId, input.classId, input.subjectId, teacherId,
          input.year, input.term,
          record.ca1, record.ca2, record.ca3, record.exam,
        ]
      );

      if (saved.rows[0].inserted) {
        created += 1;
      } else {
        updated += 1;
      }
    }

    const action = updated > 0 && created === 0 ? 'Assessment updated' : 'Assessment submitted';

    await logActivity(
      req.user,
      action,
      `${classRow.name}, ${subject.name}, ${input.term} ${input.year}: ${created} new, ${updated} updated`,
      client
    );

    return { created, updated };
  });

  res.json(result);
});


export default router;
