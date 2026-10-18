import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query, queryOne } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';

const router = Router();

// Only administrators can see or change administrator accounts.
router.use(adminOnly);


const newAdminSchema = z.object({
  name: z.string().trim().min(1, 'Required'),
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  phone: z.string().trim().default(''),
  password: z.string().min(8, 'Use at least 8 characters'),
});

const ADMIN_COLUMNS = `
  id,
  name,
  email,
  phone,
  status,
  created_at as "createdAt"
`;


/**
 * Never leave the school without an active administrator.
 */
async function otherActiveAdmins(excludeId) {
  const row = await queryOne(
    `select count(*)::int as total
       from users
      where role = 'admin' and status = 'active' and id <> $1`,
    [excludeId]
  );

  return row.total;
}


router.get('/', async (_req, res) => {
  const { rows } = await query(
    `select ${ADMIN_COLUMNS} from users where role = 'admin' order by created_at`
  );

  res.json({ data: rows });
});


router.post('/', async (req, res) => {
  const admin = newAdminSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(admin.password, 10);

  const created = await queryOne(
    `insert into users (role, name, email, password_hash, phone, status)
     values ('admin', $1, $2, $3, $4, 'active')
     returning ${ADMIN_COLUMNS}`,
    [admin.name, admin.email, passwordHash, admin.phone]
  );

  await logActivity(req.user, 'Admin created', `${admin.name} (${admin.email})`);

  res.status(201).json(created);
});


router.patch('/:id/status', async (req, res) => {
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).parse(req.body);

  if (req.params.id === req.user.id) {
    throw httpError(409, 'You cannot change your own account status.');
  }

  if (status === 'disabled' && (await otherActiveAdmins(req.params.id)) === 0) {
    throw httpError(409, 'At least one administrator must stay active.');
  }

  const admin = await queryOne(
    `update users set status = $1 where id = $2 and role = 'admin' returning name`,
    [status, req.params.id]
  );

  if (!admin) {
    throw httpError(404, 'Administrator not found.');
  }

  await logActivity(req.user, `Admin ${status === 'active' ? 'enabled' : 'disabled'}`, admin.name);

  res.json({ ok: true });
});


router.delete('/:id', async (req, res) => {
  if (req.params.id === req.user.id) {
    throw httpError(409, 'You cannot delete your own account.');
  }

  if ((await otherActiveAdmins(req.params.id)) === 0) {
    throw httpError(409, 'At least one administrator must stay active.');
  }

  const admin = await queryOne(
    `delete from users where id = $1 and role = 'admin' returning name`,
    [req.params.id]
  );

  if (!admin) {
    throw httpError(404, 'Administrator not found.');
  }

  await logActivity(req.user, 'Admin deleted', admin.name);

  res.json({ ok: true });
});


export default router;
