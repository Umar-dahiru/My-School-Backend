import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { SqlFilter, getPagination } from '../utils/filters.js';

const router = Router();

// Read-only platform registry foundation. School creation, billing and lifecycle
// mutations are separate milestones with dedicated audit controls.
router.get('/schools', async (req, res) => {
  const { page, limit, offset } = getPagination(req, 50);
  const input = z.object({
    q: z.string().trim().max(120).optional(),
    status: z.enum(['active', 'suspended', 'archived']).optional(),
  }).parse(req.query);
  const filter = new SqlFilter();

  if (input.q) filter.add('(name ilike ? or school_code ilike ?)', `%${input.q}%`, `%${input.q}%`);
  if (input.status) filter.add('status = ?', input.status);

  const count = await queryOne(
    `select count(*)::int as total from schools ${filter.where}`,
    filter.params
  );
  const { rows } = await query(
    `select id, name, school_code as "schoolCode", status,
            created_at as "createdAt", updated_at as "updatedAt"
       from schools
       ${filter.where}
      order by created_at desc, name
      limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows, total: count.total, page, limit });
});

router.get('/schools/:schoolId', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne(
    `select id, name, school_code as "schoolCode", status,
            created_at as "createdAt", updated_at as "updatedAt"
       from schools
      where id = $1`,
    [schoolId]
  );
  if (!school) throw httpError(404, 'School not found.');

  const counts = await queryOne(
    `select count(*)::int as memberships,
            count(*) filter (where role = 'school_admin' and status = 'active')::int as "activeAdmins",
            count(*) filter (where role = 'teacher' and status = 'active')::int as "activeTeachers"
       from school_memberships
      where school_id = $1`,
    [schoolId]
  );

  res.json({ ...school, counts });
});

router.get('/schools/:schoolId/code-history', async (req, res) => {
  const { schoolId } = z.object({ schoolId: z.string().uuid() }).parse(req.params);
  const school = await queryOne('select id from schools where id = $1', [schoolId]);
  if (!school) throw httpError(404, 'School not found.');

  const { rows } = await query(
    `select id, previous_code as "previousCode", new_code as "newCode",
            changed_by as "changedBy", reason, created_at as "createdAt"
       from school_code_history
      where school_id = $1
      order by created_at desc`,
    [schoolId]
  );

  res.json({ data: rows });
});

export default router;
