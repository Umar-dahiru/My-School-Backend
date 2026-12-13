import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { query, queryOne, runWithTenantContext, runWithPlatformContext } from '../db.js';
import { isValidSchoolCode, normalizeSchoolCode } from '../utils/schoolCode.js';
import { authenticate } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';
import { hostnameFromOrigin, resolveSchoolByHostname } from '../utils/schoolDomain.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
});

const loginSchema = z.object({
  schoolCode: z.string().trim().optional(),
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  password: z.string().min(1),
});

const platformLoginSchema = z.object({
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  password: z.string().min(1),
});

const languageSchema = z.object({ preferredLanguage: z.enum(['en', 'ar']) });
const profileSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  phone: z.string().trim().max(40).default(''),
});
const passwordSchema = z.object({
  currentPassword: z.string(),
  newPassword: z.string().min(8, 'Use at least 8 characters'),
});
const DUMMY_HASH = '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.';

router.post('/login', loginLimiter, async (req, res) => {
  const { schoolCode: suppliedSchoolCode, email, password } = loginSchema.parse(req.body);
  const normalizedCode = normalizeSchoolCode(suppliedSchoolCode || '');
  let school = null;

  if (suppliedSchoolCode) {
    if (isValidSchoolCode(normalizedCode)) {
      school = await runWithPlatformContext(() => queryOne(
        "select id, school_code from schools where upper(school_code) = $1 and status = 'active'",
        [normalizedCode]
      ));
    }
  } else {
    // Verified school domains remain supported as an optional routing method.
    const hostname = hostnameFromOrigin(req.get('origin'));
    school = hostname ? await resolveSchoolByHostname(hostname) : null;
  }

  if (!school) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw httpError(401, 'Invalid school code, email or password.');
  }

  const account = await runWithTenantContext(school.id, () => queryOne(
    `select u.id, u.name, u.email, u.password_hash, u.status,
            u.preferred_language, sm.id as membership_id,
            sm.role as membership_role, sm.status as membership_status,
            s.id as school_id, s.school_code, s.name as school_name,
            s.status as school_status
       from schools s
       join school_memberships sm on sm.school_id = s.id
       join users u on u.id = sm.user_id
      where s.id = $1 and lower(u.email) = $2
        and not exists (
          select 1 from platform_admins pa
           where pa.user_id = u.id and pa.status = 'active'
        )
      limit 1`,
    [school.id, email]
  ));

  const passwordMatches = await bcrypt.compare(password, account?.password_hash || DUMMY_HASH);
  if (!account || !passwordMatches || account.status !== 'active' ||
      account.membership_status !== 'active' || account.school_status !== 'active') {
    throw httpError(401, 'Invalid school code, email or password.');
  }

  const role = account.membership_role === 'school_admin' ? 'admin' : account.membership_role;
  const user = {
    id: account.id,
    name: account.name,
    role,
    membershipRole: account.membership_role,
    membershipId: account.membership_id,
    schoolId: account.school_id,
    schoolCode: account.school_code,
    schoolName: account.school_name,
    email: account.email,
    preferredLanguage: account.preferred_language || 'en',
    isPlatformAdmin: false,
  };

  await runWithTenantContext(account.school_id, async () => {
    await logActivity(user, 'Login', 'Signed in');
  });

  const token = jwt.sign(
    {
      sub: account.id,
      role,
      schoolId: account.school_id,
      membershipId: account.membership_id,
      kind: 'school_member',
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpires }
  );

  res.json({ token, user });
});

/**
 * Platform operators authenticate independently from school memberships.
 * This endpoint intentionally does not accept a school code.
 */
router.post('/platform-login', loginLimiter, async (req, res) => {
  const { email, password } = platformLoginSchema.parse(req.body);
  const account = await runWithPlatformContext(() => queryOne(
    `select u.id, u.name, u.email, u.password_hash, u.status,
            pa.status as platform_status
       from users u
       join platform_admins pa on pa.user_id = u.id
      where lower(u.email) = $1
      limit 1`,
    [email]
  ));

  const passwordMatches = await bcrypt.compare(password, account?.password_hash || DUMMY_HASH);
  if (!account || !passwordMatches || account.status !== 'active' || account.platform_status !== 'active') {
    throw httpError(401, 'Invalid platform administrator credentials.');
  }

  const user = {
    id: account.id,
    name: account.name,
    email: account.email,
    role: 'platform_admin',
    isPlatformAdmin: true,
  };
  const token = jwt.sign(
    { sub: account.id, role: 'platform_admin', kind: 'platform_admin' },
    config.jwtSecret,
    { expiresIn: config.jwtExpires }
  );

  res.json({ token, user });
});

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));

router.patch('/profile', authenticate, async (req, res) => {
  const { name, phone } = profileSchema.parse(req.body);
  const profile = await queryOne(
    `update users
        set name = $1, phone = $2, updated_at = now()
      where id = $3
      returning id, name, email, phone, preferred_language as "preferredLanguage"`,
    [name, phone, req.user.id]
  );
  if (!profile) throw httpError(404, 'Account not found.');
  if (!req.user.isPlatformAdmin) {
    await logActivity(req.user, 'Profile updated', 'Updated account name or phone');
  }
  res.json({ user: profile });
});

router.patch('/language', authenticate, async (req, res) => {
  if (req.user.isPlatformAdmin) throw httpError(403, 'Platform accounts do not have school language settings.');
  const { preferredLanguage } = languageSchema.parse(req.body);
  await query('update users set preferred_language = $1 where id = $2', [preferredLanguage, req.user.id]);
  res.json({ preferredLanguage });
});

router.post('/logout', authenticate, async (req, res) => {
  if (!req.user.isPlatformAdmin) await logActivity(req.user, 'Logout', 'Signed out');
  res.json({ ok: true });
});

router.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = passwordSchema.parse(req.body);
  const account = await queryOne('select password_hash from users where id = $1', [req.user.id]);
  if (!account || !(await bcrypt.compare(currentPassword, account.password_hash))) {
    throw httpError(400, 'Current password is incorrect.');
  }
  const newHash = await bcrypt.hash(newPassword, 10);
  await query('update users set password_hash = $1 where id = $2', [newHash, req.user.id]);
  if (!req.user.isPlatformAdmin) await logActivity(req.user, 'Password changed');
  res.json({ ok: true });
});

export default router;
