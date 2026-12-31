import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { requireTier } from '../middleware/tierAccess.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';

const router = Router();
router.use(adminOnly, requireTier(2));

router.get('/requests', async (req, res) => {
  const result = await query(
    `select l.id, l.student_id as "studentId", st.full_name as "studentName",
            st.admission_no as "admissionNumber", c.name as "className",
            l.parent_id as "parentId", p.full_name as "parentName",
            exists (select 1 from parent_school_profiles psp where psp.school_id = l.school_id and psp.parent_id = l.parent_id and psp.profile_photo_path is not null) as "hasProfilePhoto",
            p.email as "parentEmail", p.phone as "parentPhone",
            l.relationship, l.status, l.requested_at as "requestedAt"
       from parent_student_links l
       join students st on st.id = l.student_id and st.school_id = l.school_id
       join classes c on c.id = st.class_id and c.school_id = l.school_id
       join parent_accounts p on p.id = l.parent_id
      where l.school_id = $1
      order by case when l.status = 'pending' then 0 else 1 end, l.requested_at desc`,
    [req.user.schoolId]
  );
  res.json({ data: result.rows });
});

const decisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(500).default(''),
});

router.patch('/:id/decision', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = decisionSchema.parse(req.body);
  const updated = await transaction(async (client) => {
    const row = (await client.query(
      `update parent_student_links
          set status = $1, reviewed_at = now(), reviewed_by = $2, review_note = $3
        where id = $4 and school_id = $5 and status = 'pending'
        returning id, status, parent_id as "parentId", student_id as "studentId", reviewed_at as "reviewedAt", review_note as "reviewNote"`,
      [input.decision, req.user.id, input.note, id, req.user.schoolId]
    )).rows[0];
    return row || null;
  });
  if (!updated) throw httpError(404, 'Pending parent link request not found.');
  await logActivity(req.user, 'Parent link request ' + input.decision, 'linkId=' + updated.id + '; parentId=' + updated.parentId + '; studentId=' + updated.studentId + (input.note ? '; note=' + input.note : ''));
  res.json(updated);
});

export default router;
