import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { SqlFilter, getPagination } from '../utils/filters.js';

const router = Router();
router.use(requireRole('admin', 'teacher'));


// The activity log is append-only: there are no edit or delete routes.
// Admins see everything. Teachers only see their own entries.
router.get('/', async (req, res) => {
  const { page, limit, offset } = getPagination(req);
  const { q: search, action, userId, from, to } = req.query;
  const filter = new SqlFilter();
  filter.add('school_id = ?', req.user.schoolId);

  if (req.user.role === 'teacher') {
    filter.add('user_id = ?', req.user.id);
  } else if (userId) {
    filter.add('user_id = ?', userId);
  }

  if (action) filter.add('action = ?', action);
  if (search) filter.add('(user_name ilike ? or details ilike ?)', `%${search}%`);
  if (from) filter.add('created_at >= ?', from);
  if (to) filter.add('created_at < (?::date + 1)', to);

  const count = await queryOne(
    `select count(*)::int as total from activity_logs ${filter.where}`,
    filter.params
  );

  const { rows } = await query(
    `select id,
            user_id     as "userId",
            user_name   as "userName",
            role,
            action,
            details,
            created_at  as "createdAt"
       from activity_logs
       ${filter.where}
      order by created_at desc
      limit ${limit} offset ${offset}`,
    filter.params
  );

  res.json({ data: rows, total: count.total, page, limit });
});


export default router;
