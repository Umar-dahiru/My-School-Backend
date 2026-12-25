import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { query, transaction, runWithTenantIdentityLookup } from '../db.js';
import { adminOnly } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { requireFeature } from '../utils/featureAccess.js';
import { logActivity } from '../utils/activity.js';
import { assertNotActivePlatformAdmin } from '../utils/membership.js';
import { normalizePhone } from '../utils/phone.js';

const router = Router();

// School administrator management is scoped to the authenticated school.
// The global users table stores identities; school_memberships stores authority.
router.use(adminOnly);

const optionalNigerianPhoneSchema = z.string().trim().max(40).default('')
  .superRefine((value, context) => {
    if (value && !normalizePhone(value)) {
      context.addIssue({ code: 'custom', message: 'Enter a valid Nigerian mobile number.' });
    }
  })
  .transform((value) => normalizePhone(value));

const newAdminSchema = z.object({
  name: z.string().trim().min(1, 'Required'),
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  phone: optionalNigerianPhoneSchema,
  password: z.string().min(8, 'Use at least 8 characters'),
});

const ADMIN_COLUMNS = `
  u.id,
  u.name,
  u.email,
  u.phone,
  sm.id as "membershipId",
  sm.status,
  sm.created_at as "createdAt",
  sm.profile_photo_path is not null as "hasProfilePhoto"
`;

router.get('/', async (req, res) => {
  const { rows } = await query(
    `select ${ADMIN_COLUMNS}
       from school_memberships sm
       join users u on u.id = sm.user_id
      where sm.school_id = $1
        and sm.role = 'school_admin'
      order by sm.created_at`,
    [req.user.schoolId]
  );
  res.json({ data: rows });
});

router.post('/', requireFeature('staff_management'), async (req, res) => {
  const admin = newAdminSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(admin.password, 10);

  const created = await runWithTenantIdentityLookup(req.user.schoolId, () => transaction(async (client) => {
    let user = (await client.query(
      `select id, name, email, phone, status
         from users
        where lower(email) = lower($1)
        limit 1
        for update`,
      [admin.email]
    )).rows[0];

    if (user && user.status !== 'active') {
      throw httpError(409, 'This existing user account is disabled. Reactivate the global account before adding a school membership.');
    }

    if (!user) {
      user = (await client.query(
        `insert into users (role, name, email, password_hash, phone, status)
         values ('admin', $1, $2, $3, $4, 'active')
         returning id, name, email, phone`,
        [admin.name, admin.email, passwordHash, admin.phone]
      )).rows[0];
    } else if (!user.phone && admin.phone) {
      const updated = await client.query(
        "update users set phone = $1 where id = $2 and (phone is null or phone = '') returning phone",
        [admin.phone, user.id]
      );
      if (updated.rows[0]) user.phone = updated.rows[0].phone;
    }

    await assertNotActivePlatformAdmin(client, user.id);

    const existingMembership = await client.query(
      `select id from school_memberships
        where school_id = $1 and user_id = $2`,
      [req.user.schoolId, user.id]
    );
    if (existingMembership.rowCount) {
      throw httpError(409, 'This user already has a membership in your school.');
    }

    const membership = (await client.query(
      `insert into school_memberships (school_id, user_id, role, status)
       values ($1, $2, 'school_admin', 'active')
       returning id, status, created_at as "createdAt"`,
      [req.user.schoolId, user.id]
    )).rows[0];

    await logActivity(
      req.user,
      'School administrator added',
      `${user.name} (${user.email})`,
      client
    );

    return { ...user, membershipId: membership.id, status: membership.status, createdAt: membership.createdAt };
  }));

  res.status(201).json(created);
});

router.patch('/:id/status', async (req, res) => {
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).parse(req.body);
  if (req.params.id === req.user.membershipId) {
    throw httpError(409, 'You cannot change your own school membership status.');
  }

  const updated = await transaction(async (client) => {
    const membership = (await client.query(
      `select sm.id, sm.user_id as "userId", u.name, sm.status
         from school_memberships sm
         join users u on u.id = sm.user_id
        where sm.id = $1 and sm.school_id = $2 and sm.role = 'school_admin'
        for update`,
      [req.params.id, req.user.schoolId]
    )).rows[0];

    if (!membership) throw httpError(404, 'School administrator not found.');

    if (status === 'disabled' && membership.status === 'active') {
      const active = await client.query(
        `select count(*)::int as total
           from school_memberships
          where school_id = $1 and role = 'school_admin'
            and status = 'active' and id <> $2`,
        [req.user.schoolId, membership.id]
      );
      if (active.rows[0].total === 0) {
        throw httpError(409, 'At least one school administrator must stay active.');
      }
    }

    await client.query(
      'update school_memberships set status = $1, updated_at = now() where id = $2 and school_id = $3',
      [status, membership.id, req.user.schoolId]
    );
    await logActivity(
      req.user,
      `School administrator ${status === 'active' ? 'enabled' : 'disabled'}`,
      membership.name,
      client
    );
    return membership;
  });

  res.json({ ok: true, userId: updated.userId });
});

router.delete('/:id', async (req, res) => {
  if (req.params.id === req.user.membershipId) {
    throw httpError(409, 'You cannot remove your own school membership.');
  }

  await transaction(async (client) => {
    const membership = (await client.query(
      `select sm.id, sm.user_id as "userId", u.name
         from school_memberships sm
         join users u on u.id = sm.user_id
        where sm.id = $1 and sm.school_id = $2 and sm.role = 'school_admin'
        for update`,
      [req.params.id, req.user.schoolId]
    )).rows[0];

    if (!membership) throw httpError(404, 'School administrator not found.');

    const active = await client.query(
      `select count(*)::int as total
         from school_memberships
        where school_id = $1 and role = 'school_admin'
          and status = 'active' and id <> $2`,
      [req.user.schoolId, membership.id]
    );
    if (active.rows[0].total === 0) {
      throw httpError(409, 'At least one active school administrator must remain.');
    }

    await client.query('delete from school_memberships where id = $1 and school_id = $2', [membership.id, req.user.schoolId]);
    await logActivity(req.user, 'School administrator removed', membership.name, client);
  });

  res.json({ ok: true });
});

export default router;
