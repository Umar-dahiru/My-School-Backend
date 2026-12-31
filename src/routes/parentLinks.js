import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db.js';
import { adminOnly, requireRole } from '../middleware/auth.js';
import { requireTier } from '../middleware/tierAccess.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { getPagination } from '../utils/filters.js';

const router = Router();

// Teachers may see only parent contact details for students in assigned classes.
router.get('/class-parents', requireRole('admin', 'teacher'), requireTier(2), async (req, res) => {
  const { rows } = await query(
    "select distinct p.id as \"parentId\", p.full_name as \"parentName\", p.email as \"parentEmail\", p.phone as \"parentPhone\", st.id as \"studentId\", st.full_name as \"studentName\", c.name as \"className\", l.relationship from parent_student_links l join parent_accounts p on p.id = l.parent_id join students st on st.school_id = l.school_id and st.id = l.student_id join classes c on c.school_id = st.school_id and c.id = st.class_id where l.school_id = $1 and l.status = 'approved' and ($2::boolean or c.class_teacher_id = $3 or exists (select 1 from teacher_assignments ta where ta.school_id = $1 and ta.class_id = c.id and ta.teacher_id = $3 and ta.status = 'active')) order by p.full_name, st.full_name",
    [req.user.schoolId, req.user.role === 'admin', req.user.id]
  );
  res.json({ data: rows });
});

router.use(adminOnly, requireTier(2));

router.get('/requests', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);
  const input = z.object({
    q: z.string().trim().max(120).optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'unlinked']).optional(),
  }).parse(req.query);
  const params = [req.user.schoolId];
  const conditions = ['l.school_id = $1'];
  if (input.status) {
    params.push(input.status);
    conditions.push('l.status = $' + params.length);
  }
  if (input.q) {
    params.push('%' + input.q + '%');
    const index = params.length;
    conditions.push('(p.full_name ilike $' + index + ' or p.email ilike $' + index + ' or p.phone ilike $' + index + ' or st.full_name ilike $' + index + ')');
  }
  const where = conditions.join(' and ');
  const count = await queryOne(
    'select count(*)::int as total from parent_student_links l join parent_accounts p on p.id = l.parent_id join students st on st.school_id = l.school_id and st.id = l.student_id where ' + where,
    params
  );
  const { rows } = await query(
    'select l.id, l.student_id as "studentId", st.full_name as "studentName", st.admission_no as "admissionNumber", c.name as "className", l.parent_id as "parentId", p.full_name as "parentName", exists (select 1 from parent_school_profiles psp where psp.school_id = l.school_id and psp.parent_id = l.parent_id and psp.profile_photo_path is not null) as "hasProfilePhoto", p.email as "parentEmail", p.phone as "parentPhone", l.relationship, l.status, l.requested_at as "requestedAt", l.reviewed_at as "reviewedAt", l.review_note as "reviewNote" from parent_student_links l join students st on st.id = l.student_id and st.school_id = l.school_id join classes c on c.id = st.class_id and c.school_id = l.school_id join parent_accounts p on p.id = l.parent_id where ' + where + ' order by case when l.status = ' + "'pending'" + ' then 0 else 1 end, l.requested_at desc limit ' + limit + ' offset ' + offset,
    params
  );
  res.json({ data: rows, total: count.total, page, limit });
});

// Searchable, paginated parents who have a relationship record in this school.
router.get('/parents', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);
  const parsed = z.object({
    q: z.string().trim().max(120).optional(),
    status: z.enum(['pending', 'approved', 'disabled', 'no_linked_child']).optional(),
  }).parse(req.query);
  const conditions = ["exists (select 1 from parent_student_links scoped where scoped.school_id = $1 and scoped.parent_id = p.id)"];
  const params = [req.user.schoolId];
  if (parsed.q) {
    const term = '%' + parsed.q + '%';
    params.push(term, term, term, term);
    conditions.push("(p.full_name ilike $2 or p.phone ilike $3 or p.email ilike $4 or exists (select 1 from parent_student_links search_link join students search_student on search_student.school_id = search_link.school_id and search_student.id = search_link.student_id where search_link.school_id = $1 and search_link.parent_id = p.id and search_student.full_name ilike $5))");
  }
  if (parsed.status === 'pending') conditions.push("exists (select 1 from parent_student_links x where x.school_id = $1 and x.parent_id = p.id and x.status = 'pending')");
  if (parsed.status === 'approved') conditions.push("exists (select 1 from parent_student_links x where x.school_id = $1 and x.parent_id = p.id and x.status = 'approved')");
  if (parsed.status === 'disabled') conditions.push("p.status = 'suspended'");
  if (parsed.status === 'no_linked_child') conditions.push("not exists (select 1 from parent_student_links x where x.school_id = $1 and x.parent_id = p.id and x.status = 'approved')");
  const where = conditions.join(' and ');
  const count = await queryOne("select count(*)::int as total from parent_accounts p where " + where, params);
  const rowsResult = await query(
    "select p.id, p.full_name as \"name\", p.email, p.phone, p.status, p.created_at as \"createdAt\", p.last_sign_in_at as \"lastSignInAt\", links.\"approvedChildren\", links.\"pendingRequests\", links.\"totalLinks\" from parent_accounts p left join lateral (select count(*) filter (where status = 'approved')::int as \"approvedChildren\", count(*) filter (where status = 'pending')::int as \"pendingRequests\", count(*)::int as \"totalLinks\" from parent_student_links where school_id = $1 and parent_id = p.id) links on true where " + where + " order by p.full_name asc, p.id asc limit " + limit + " offset " + offset,
    params
  );
  res.json({ data: rowsResult.rows, total: count.total, page, limit });
});

// Parent detail and activity are limited to this school.
router.get('/parents/:parentId', async (req, res) => {
  const parentId = z.string().uuid().parse(req.params.parentId);
  const parent = await queryOne(
    "select p.id, p.full_name as \"name\", p.email, p.phone, p.status, p.created_at as \"createdAt\", p.last_sign_in_at as \"lastSignInAt\" from parent_accounts p where p.id = $1 and exists (select 1 from parent_student_links l where l.school_id = $2 and l.parent_id = p.id)",
    [parentId, req.user.schoolId]
  );
  if (!parent) throw httpError(404, 'Parent not found in this school.');
  const [links, activity] = await Promise.all([
    query(
      "select l.id, l.student_id as \"studentId\", st.full_name as \"studentName\", st.admission_no as \"admissionNumber\", c.name as \"className\", l.relationship, l.status, l.requested_at as \"requestedAt\", l.reviewed_at as \"reviewedAt\", l.review_note as \"reviewNote\" from parent_student_links l join students st on st.school_id = l.school_id and st.id = l.student_id join classes c on c.school_id = st.school_id and c.id = st.class_id where l.school_id = $1 and l.parent_id = $2 order by l.requested_at desc",
      [req.user.schoolId, parentId]
    ),
    query(
      "select id, user_name as \"userName\", role, action, details, created_at as \"createdAt\" from activity_logs where school_id = $1 and (user_id = $2 or details like $3 or details like $4) order by created_at desc limit 50",
      [req.user.schoolId, parentId, '%parentId=' + parentId + '%', '%parentAccountId=' + parentId + '%']
    ),
  ]);
  res.json({ data: { ...parent, links: links.rows, activity: activity.rows } });
});

router.get('/parents/:parentId/eligible-students', async (req, res) => {
  const parentId = z.string().uuid().parse(req.params.parentId);
  const input = z.object({ q: z.string().trim().max(120).optional() }).parse(req.query);
  const parent = await queryOne(
    'select id from parent_accounts where id = $1 and exists (select 1 from parent_student_links where school_id = $2 and parent_id = $1)',
    [parentId, req.user.schoolId]
  );
  if (!parent) throw httpError(404, 'Parent not found in this school.');
  const params = [req.user.schoolId, parentId];
  let search = '';
  if (input.q) {
    params.push('%' + input.q + '%');
    search = ' and (st.full_name ilike $3 or st.admission_no ilike $3)';
  }
  const { rows } = await query(
    "select st.id, st.full_name as \"name\", st.admission_no as \"admissionNumber\", c.name as \"className\" from students st join classes c on c.school_id = st.school_id and c.id = st.class_id where st.school_id = $1 and st.status = 'Active' and not exists (select 1 from parent_student_links l where l.school_id = $1 and l.student_id = st.id and l.parent_id = $2 and l.status in ('pending', 'approved', 'rejected'))" + search + ' order by st.full_name limit 50',
    params
  );
  res.json({ data: rows });
});

router.post('/parents/:parentId/links', async (req, res) => {
  const parentId = z.string().uuid().parse(req.params.parentId);
  const input = z.object({
    studentId: z.string().uuid(),
    relationship: z.enum(['Parent', 'Mother', 'Father', 'Guardian']).default('Parent'),
  }).parse(req.body);
  const parent = await queryOne(
    'select id from parent_accounts where id = $1 and exists (select 1 from parent_student_links where school_id = $2 and parent_id = $1)',
    [parentId, req.user.schoolId]
  );
  if (!parent) throw httpError(404, 'Parent not found in this school.');
  const student = await queryOne(
    "select id from students where school_id = $1 and id = $2 and status = 'Active'",
    [req.user.schoolId, input.studentId]
  );
  if (!student) throw httpError(404, 'Active student not found in this school.');
  const linked = await queryOne(
    "insert into parent_student_links (school_id, student_id, parent_id, relationship, status, requested_at, reviewed_at, reviewed_by, review_note) values ($1, $2, $3, $4, 'approved', now(), now(), $5, 'Linked by school administrator') on conflict (school_id, student_id, parent_id) do update set relationship = excluded.relationship, status = 'approved', requested_at = now(), reviewed_at = now(), reviewed_by = excluded.reviewed_by, review_note = excluded.review_note where parent_student_links.status = 'unlinked' returning id, status, student_id as \"studentId\"",
    [req.user.schoolId, input.studentId, parentId, input.relationship, req.user.id]
  );
  if (!linked) throw httpError(409, 'This parent already has a pending or active link for this child.');
  await logActivity(req.user, 'Parent linked to student', 'parentId=' + parentId + '; studentId=' + input.studentId + '; linkId=' + linked.id);
  res.status(201).json(linked);
});

router.patch('/parents/:parentId/links/:linkId/unlink', async (req, res) => {
  const parentId = z.string().uuid().parse(req.params.parentId);
  const linkId = z.string().uuid().parse(req.params.linkId);
  const input = z.object({ reason: z.string().trim().max(500).default('') }).parse(req.body);
  const updated = await queryOne(
    "update parent_student_links set status = 'unlinked', reviewed_at = now(), reviewed_by = $1, review_note = $2 where id = $3 and parent_id = $4 and school_id = $5 and status in ('pending', 'approved', 'rejected') returning id, student_id as \"studentId\", status",
    [req.user.id, input.reason, linkId, parentId, req.user.schoolId]
  );
  if (!updated) throw httpError(404, 'Parent link not found in this school.');
  await logActivity(req.user, 'Parent-child link removed', 'parentId=' + parentId + '; studentId=' + updated.studentId + '; linkId=' + linkId + (input.reason ? '; reason=' + input.reason : ''));
  res.json(updated);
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
