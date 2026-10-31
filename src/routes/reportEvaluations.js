import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { canViewClass } from '../utils/access.js';

const router = Router();
const TERMS = ['First Term', 'Second Term', 'Third Term'];
const AFFECTIVE = ['punctuality', 'neatness', 'honesty', 'cooperation', 'attentiveness', 'obedience'];
const PSYCHOMOTOR = ['handwriting', 'drawing', 'sports', 'practicalSkills', 'creativity', 'coordination'];
const rating = z.number().int().min(1).max(5);
const affectiveSchema = z.object(Object.fromEntries(AFFECTIVE.map((key) => [key, rating]))).strict();
const psychomotorSchema = z.object(Object.fromEntries(PSYCHOMOTOR.map((key) => [key, rating]))).strict();
const periodSchema = z.object({ year: z.string().min(4), term: z.enum(TERMS) });

router.get('/:classId', async (req, res) => {
  const { year, term } = periodSchema.parse(req.query);
  if (!(await canViewClass(req.user, req.params.classId))) throw httpError(403, 'This is not one of your classes.');
  const classRow = await queryOne('select id, name from classes where id = $1', [req.params.classId]);
  if (!classRow) throw httpError(404, 'Class not found.');
  const { rows: students } = await query(
    `select id, full_name as name, admission_no as "admissionNo"
       from students where class_id = $1 and status = 'Active' order by full_name`,
    [classRow.id]
  );
  const { rows: evaluations } = await query(
    `select student_id as "studentId", affective, psychomotor,
            teacher_comment as "teacherComment", principal_comment as "principalComment",
            updated_at as "updatedAt"
       from student_report_evaluations
      where class_id = $1 and academic_year = $2 and term = $3`,
    [classRow.id, year, term]
  );
  res.json({ class: classRow, year, term, students, evaluations });
});

router.put('/:classId', async (req, res) => {
  const input = z.object({
    year: z.string().min(4),
    term: z.enum(TERMS),
    studentId: z.string().uuid(),
    affective: affectiveSchema,
    psychomotor: psychomotorSchema,
    teacherComment: z.string().trim().max(600).optional(),
    principalComment: z.string().trim().max(600).optional(),
  }).strict().parse(req.body);

  if (!(await canViewClass(req.user, req.params.classId))) throw httpError(403, 'This is not one of your classes.');
  if (req.user.role !== 'admin' && input.principalComment !== undefined) {
    throw httpError(403, 'Only an administrator can save the principal comment.');
  }
  const student = await queryOne(
    `select full_name as name from students where id = $1 and class_id = $2 and status = 'Active'`,
    [input.studentId, req.params.classId]
  );
  if (!student) throw httpError(400, 'The selected student is not an active member of this class.');

  await transaction(async (client) => {
    await client.query(
      `insert into student_report_evaluations
        (student_id, class_id, academic_year, term, affective, psychomotor,
         teacher_comment, principal_comment, teacher_id, principal_id, updated_at)
       values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8,
               case when $9 = 'teacher' and $11::boolean then $10::uuid else null end,
               case when $9 = 'admin' and $12::boolean then $10::uuid else null end, now())
       on conflict (student_id, class_id, academic_year, term) do update set
         affective = excluded.affective,
         psychomotor = excluded.psychomotor,
         teacher_comment = case when $11::boolean then excluded.teacher_comment else student_report_evaluations.teacher_comment end,
         principal_comment = case when $12::boolean then excluded.principal_comment else student_report_evaluations.principal_comment end,
         teacher_id = case when $13::boolean then excluded.teacher_id else student_report_evaluations.teacher_id end,
         principal_id = case when $14::boolean then excluded.principal_id else student_report_evaluations.principal_id end,
         updated_at = now()`,
      [
        input.studentId, req.params.classId, input.year, input.term,
        JSON.stringify(input.affective), JSON.stringify(input.psychomotor),
        input.teacherComment ?? '', input.principalComment ?? '',
        req.user.role, req.user.id,
        input.teacherComment !== undefined,
        input.principalComment !== undefined && req.user.role === 'admin',
        input.teacherComment !== undefined && req.user.role === 'teacher',
        input.principalComment !== undefined && req.user.role === 'admin',
      ]
    );
    await logActivity(req.user, 'Report-card evaluation saved', `${student.name}, ${input.term} ${input.year}`, client);
  });
  res.json({ ok: true });
});

export default router;
