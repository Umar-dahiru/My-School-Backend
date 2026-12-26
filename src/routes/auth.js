import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { clientIpKeyGenerator } from '../utils/clientIp.js';
import { cloudflareRateLimit } from '../utils/cloudflareRateLimit.js';
import { z } from 'zod';
import { config } from '../config.js';
import { query, queryOne, transaction, runWithTenantContext, runWithPlatformContext } from '../db.js';
import { normalizePhone } from '../utils/phone.js';
import { SCHOOL_LOGIN_ERROR, getSchoolLoginMode, normalizeSchoolLoginIdentifier, toSchoolChoices } from '../utils/schoolLogin.js';
import { authenticate } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';

import { sendBlock, isEmailConfigured } from '../services/email.js';
import {
  createAccessToken, createRefreshSession, readRefreshCookie, setRefreshCookie, clearRefreshCookie,
  rotateRefreshSession, revokeRefreshFamilyByToken, revokeRefreshFamilyById,
} from '../utils/authSessions.js';

const router = Router();

export const LOGIN_RATE_LIMIT = Object.freeze({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
});

const loginLimiter = rateLimit({
  ...LOGIN_RATE_LIMIT,
  keyGenerator: clientIpKeyGenerator,
  message: { error: SCHOOL_LOGIN_ERROR },
});
const sharedLoginLimiter = cloudflareRateLimit('SCHOOL_LOGIN_SHARED_LIMITER', 'school-auth', { message: { error: SCHOOL_LOGIN_ERROR } });
const sharedRecoveryLimiter = cloudflareRateLimit('AUTH_RECOVERY_SHARED_LIMITER', 'auth-recovery');
const sharedResetLimiter = cloudflareRateLimit('AUTH_RESET_SHARED_LIMITER', 'auth-reset');
const sharedRefreshLimiter = cloudflareRateLimit('AUTH_REFRESH_SHARED_LIMITER', 'auth-refresh');

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(128),
});
const chooseSchoolSchema = z.object({
  challengeToken: z.string().min(20).max(2048),
  membershipId: z.string().uuid(),
});

const platformLoginSchema = z.object({
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  password: z.string().min(1),
});

const languageSchema = z.object({ preferredLanguage: z.enum(['en', 'ar']) });
const optionalNigerianPhoneSchema = z.string().trim().max(40).default('')
  .superRefine((value, context) => {
    if (value && !normalizePhone(value)) {
      context.addIssue({ code: 'custom', message: 'Enter a valid Nigerian mobile number.' });
    }
  })
  .transform((value) => normalizePhone(value));
const profileSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  phone: optionalNigerianPhoneSchema,
});
const passwordSchema = z.object({
  currentPassword: z.string(),
  newPassword: z.string().min(8, 'Use at least 8 characters'),
});
const forgotPlatformPasswordLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const resetPlatformPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const forgotPlatformPasswordSchema = z.object({ email: z.string().trim().email().transform((email) => email.toLowerCase()) });
const resetPlatformPasswordSchema = z.object({ token: z.string().min(32).max(256), newPassword: z.string().min(12).max(128) });
const forgotSchoolPasswordLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const resetSchoolPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });
const forgotSchoolPasswordSchema = z.object({ identifier: z.string().trim().min(1).max(254) });
const resetSchoolPasswordSchema = z.object({ token: z.string().min(32).max(256), newPassword: z.string().min(12).max(128) });
export const AUTH_REFRESH_RATE_LIMIT_OPTIONS = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const sessionType = req.get('x-nextech-session-type') || 'unknown';
    const token = readRefreshCookie(req, sessionType) || 'missing-refresh-cookie';
    const tokenKey = createHash('sha256').update(`${sessionType}:${token}`).digest('hex');
    return `${clientIpKeyGenerator(req)}:${tokenKey}`;
  },
});
const refreshLimiter = rateLimit(AUTH_REFRESH_RATE_LIMIT_OPTIONS);
const hashResetToken = (token) => createHash('sha256').update(token).digest('hex');

export function requireNonParentAccount(req, _res, next) {
  if (req.user?.isParent) {
    return next(httpError(403, 'Parent accounts must use Parent Portal account settings.'));
  }
  return next();
}
const DUMMY_HASH = '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.';

async function completeSchoolLogin(req, res, account) {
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

  const token = createAccessToken(jwt, {
    sub: account.id,
    role,
    schoolId: account.school_id,
    membershipId: account.membership_id,
    kind: 'school_member',
  });
  const refreshToken = await createRefreshSession({
    userId: account.id,
    schoolId: account.school_id,
    membershipId: account.membership_id,
  });
  setRefreshCookie(req, res, refreshToken, 'school_member');
  return res.json({ token, user });
}

router.post('/login', sharedLoginLimiter, loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    await bcrypt.compare(String(req.body?.password ?? ''), DUMMY_HASH);
    throw httpError(401, SCHOOL_LOGIN_ERROR);
  }

  const { identifier, password } = parsed.data;
  const normalized = normalizeSchoolLoginIdentifier(identifier);
  if (!normalized) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw httpError(401, SCHOOL_LOGIN_ERROR);
  }

  const account = await runWithPlatformContext(() => queryOne(
    `select u.id, u.name, u.email, u.password_hash, u.status,
            u.preferred_language
       from users u
      where ${normalized.type === 'email' ? 'lower(u.email) = $1' : 'u.phone = $1'}
        and not exists (
          select 1 from platform_admins pa
           where pa.user_id = u.id and pa.status = 'active'
        )
      limit 1`,
    [normalized.value]
  ));

  const passwordMatches = await bcrypt.compare(password, account?.password_hash || DUMMY_HASH);
  if (!account || !passwordMatches || account.status !== 'active') {
    throw httpError(401, SCHOOL_LOGIN_ERROR);
  }

  // This query runs only after password verification, so school names and
  // membership choices are never disclosed to an unauthenticated caller.
  const memberships = await runWithPlatformContext(() => query(
    `select sm.id as membership_id, sm.role as membership_role,
            sm.school_id, s.school_code, s.name as school_name,
            u.id, u.name, u.email, u.preferred_language
       from school_memberships sm
       join schools s on s.id = sm.school_id
       join users u on u.id = sm.user_id
      where sm.user_id = $1
        and sm.status = 'active'
        and s.status = 'active'
        and u.status = 'active'
        and not exists (
          select 1 from platform_admins pa
           where pa.user_id = u.id and pa.status = 'active'
        )
      order by s.name, sm.id`,
    [account.id]
  ));

  const mode = getSchoolLoginMode(memberships.rows);
  if (mode === 'none') throw httpError(401, SCHOOL_LOGIN_ERROR);
  if (mode === 'multiple') {
    const challengeToken = jwt.sign(
      { sub: account.id, kind: 'school_selection' },
      `${config.jwtSecret}:${account.password_hash}`,
      { expiresIn: '5m' }
    );
    return res.json({
      requiresSchoolSelection: true,
      challengeToken,
      schools: toSchoolChoices(memberships.rows),
    });
  }

  return completeSchoolLogin(req, res, memberships.rows[0]);
});

router.post('/choose-school', sharedLoginLimiter, loginLimiter, async (req, res) => {
  const parsed = chooseSchoolSchema.safeParse(req.body);
  if (!parsed.success) throw httpError(401, SCHOOL_LOGIN_ERROR);

  const decoded = jwt.decode(parsed.data.challengeToken);
  if (!decoded || typeof decoded !== 'object' || decoded.kind !== 'school_selection' || !decoded.sub) {
    throw httpError(401, SCHOOL_LOGIN_ERROR);
  }
  const challengeAccount = await runWithPlatformContext(() => queryOne(
    `select u.id, u.password_hash
       from users u
      where u.id = $1 and u.status = 'active'
        and not exists (
          select 1 from platform_admins pa
           where pa.user_id = u.id and pa.status = 'active'
        )
      limit 1`,
    [decoded.sub]
  ));
  if (!challengeAccount) throw httpError(401, SCHOOL_LOGIN_ERROR);

  let challenge;
  try {
    // Binding the signature key to the current password hash invalidates an
    // outstanding school-selection challenge after a password reset/change.
    challenge = jwt.verify(
      parsed.data.challengeToken,
      `${config.jwtSecret}:${challengeAccount.password_hash}`
    );
  } catch {
    throw httpError(401, SCHOOL_LOGIN_ERROR);
  }
  if (!challenge || challenge.kind !== 'school_selection' || challenge.sub !== challengeAccount.id) {
    throw httpError(401, SCHOOL_LOGIN_ERROR);
  }

  const membership = await runWithPlatformContext(() => queryOne(
    `select sm.id as membership_id, sm.role as membership_role,
            sm.school_id, s.school_code, s.name as school_name,
            u.id, u.name, u.email, u.preferred_language
       from school_memberships sm
       join schools s on s.id = sm.school_id
       join users u on u.id = sm.user_id
      where sm.id = $1
        and sm.user_id = $2
        and sm.status = 'active'
        and s.status = 'active'
        and u.status = 'active'
        and not exists (
          select 1 from platform_admins pa
           where pa.user_id = u.id and pa.status = 'active'
        )
      limit 1`,
    [parsed.data.membershipId, challenge.sub]
  ));
  if (!membership) throw httpError(401, SCHOOL_LOGIN_ERROR);

  return completeSchoolLogin(req, res, membership);
});

/**
 * Platform operators authenticate independently from school memberships.
 * This endpoint intentionally does not accept a school code.
 */
router.post('/platform-login', sharedLoginLimiter, loginLimiter, async (req, res) => {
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
  const token = createAccessToken(jwt, { sub: account.id, role: 'platform_admin', kind: 'platform_admin' });
  const refreshToken = await createRefreshSession({ userId: account.id });
  setRefreshCookie(req, res, refreshToken, 'platform_admin');

  res.json({ token, user });
});


/** Platform-admin recovery uses a random one-time token; only its SHA-256 digest is stored. */
router.post('/forgot-platform-password', sharedRecoveryLimiter, forgotPlatformPasswordLimiter, async (req, res) => {
  const { email } = forgotPlatformPasswordSchema.parse(req.body);
  const genericMessage = 'If an active platform administrator account matches that email, a password reset link will be sent shortly.';
  if (!isEmailConfigured() || !config.frontendUrl) {
    console.error('Platform password recovery unavailable: email provider or FRONTEND_URL is not configured.');
    return res.json({ message: genericMessage });
  }

  const account = await runWithPlatformContext(() => queryOne(
    `select u.id, u.email from users u
       join platform_admins pa on pa.user_id = u.id
      where lower(u.email) = $1 and u.status = 'active' and pa.status = 'active'
      limit 1`, [email]
  ));

  if (account) {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashResetToken(token);
    await runWithPlatformContext(() => transaction(async (client) => {
      await client.query(
        "update platform_admin_password_resets set used_at = now() where user_id = $1 and used_at is null",
        [account.id]
      );
      await client.query(
        "insert into platform_admin_password_resets (user_id, token_hash, expires_at) values ($1, $2, now() + interval '30 minutes')",
        [account.id, tokenHash]
      );
    }));

    const resetUrl = new URL('/platform/reset-password', config.frontendUrl);
    resetUrl.searchParams.set('token', token);
    try {
      const result = await sendBlock({
        fromName: 'Nextech SMS',
        subject: 'Reset your Nextech Platform Admin password',
        text: 'A password reset was requested for your Nextech SMS Platform Admin account. Use this one-time link within 30 minutes:\n\n' + resetUrl.toString() + '\n\nIf you did not request this, ignore this email.',
        html: '<p>A password reset was requested for your Nextech SMS Platform Admin account.</p><p><a href="' + resetUrl.toString() + '">Reset your password</a></p><p>This one-time link expires in 30 minutes. If you did not request this, ignore this email.</p>',
        recipients: [account.email],
      });
      if (result.failures?.length || result.rejected?.length) throw new Error('Reset email delivery failed.');
    } catch (error) {
      console.error('Platform password reset email delivery failed:', error.message);
      await runWithPlatformContext(() => query(
        'update platform_admin_password_resets set used_at = now() where token_hash = $1 and used_at is null',
        [tokenHash]
      ));
    }
  }
  res.json({ message: genericMessage });
});

router.post('/reset-platform-password', sharedResetLimiter, resetPlatformPasswordLimiter, async (req, res) => {
  const { token, newPassword } = resetPlatformPasswordSchema.parse(req.body);
  const tokenHash = hashResetToken(token);
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const changed = await runWithPlatformContext(() => transaction(async (client) => {
    const reset = (await client.query(
      `update platform_admin_password_resets set used_at = now()
        where token_hash = $1 and used_at is null and expires_at > now()
        returning user_id`, [tokenHash]
    )).rows[0];
    if (!reset) return false;

    const updated = await client.query(
      `update users u set password_hash = $1
        where u.id = $2 and u.status = 'active'
          and exists (select 1 from platform_admins pa where pa.user_id = u.id and pa.status = 'active')`,
      [passwordHash, reset.user_id]
    );
    if (updated.rowCount !== 1) throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
    await client.query('update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where user_id = $1', [reset.user_id]);
    await client.query(
      'update platform_admin_password_resets set used_at = now() where user_id = $1 and used_at is null',
      [reset.user_id]
    );
    return true;
  }));
  if (!changed) throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
  res.json({ message: 'Your Platform Admin password has been reset. You can now sign in.' });
});


/** School-member recovery resolves the global identity without requiring a school code. */
router.post('/forgot-school-password', sharedRecoveryLimiter, forgotSchoolPasswordLimiter, async (req, res) => {
  const genericMessage = 'If an active school account matches those details, a password reset link will be sent shortly.';
  const parsed = forgotSchoolPasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.json({ message: genericMessage });

  const normalized = normalizeSchoolLoginIdentifier(parsed.data.identifier);
  if (!normalized) return res.json({ message: genericMessage });
  if (!isEmailConfigured() || !config.frontendUrl) {
    console.error('School password recovery unavailable: email provider or FRONTEND_URL is not configured.');
    return res.json({ message: genericMessage });
  }

  const account = await runWithPlatformContext(() => queryOne(
    `select u.id, u.email, sm.school_id
       from users u
       join school_memberships sm on sm.user_id = u.id
       join schools s on s.id = sm.school_id
      where ${normalized.type === 'email' ? 'lower(u.email) = $1' : 'u.phone = $1'}
        and u.status = 'active'
        and sm.status = 'active'
        and s.status = 'active'
        and not exists (
          select 1 from platform_admins pa
           where pa.user_id = u.id and pa.status = 'active'
        )
      order by sm.created_at, sm.id
      limit 1`,
    [normalized.value]
  ));
  if (!account) return res.json({ message: genericMessage });

  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashResetToken(token);
  await runWithPlatformContext(() => transaction(async (client) => {
    await client.query(
      "update school_password_resets set used_at = now() where user_id = $1 and used_at is null",
      [account.id]
    );
    await client.query(
      "insert into school_password_resets (user_id, school_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '30 minutes')",
      [account.id, account.school_id, tokenHash]
    );
  }));

  const resetUrl = new URL('/reset-password', config.frontendUrl);
  resetUrl.searchParams.set('token', token);
  try {
    const result = await sendBlock({
      fromName: 'Nextech SMS',
      subject: 'Reset your Nextech SMS school account password',
      text: 'A password reset was requested for your Nextech SMS school account. Use this one-time link within 30 minutes:\n\n' + resetUrl.toString() + '\n\nIf you did not request this, ignore this email.',
      html: '<p>A password reset was requested for your Nextech SMS school account.</p><p><a href="' + resetUrl.toString() + '">Reset your password</a></p><p>This one-time link expires in 30 minutes. If you did not request this, ignore this email.</p>',
      recipients: [account.email],
    });
    if (!result.accepted || result.failures?.length || result.rejected?.length) {
      throw new Error('Brevo did not accept the password reset email.');
    }
  } catch (error) {
    console.error('School password reset email delivery failed:', error.message);
    await runWithPlatformContext(() => query(
      'update school_password_resets set used_at = now() where token_hash = $1 and used_at is null',
      [tokenHash]
    ));
    throw httpError(502, 'We could not confirm that the reset email was accepted by the email provider. Please try again later.');
  }
  return res.json({ message: genericMessage });
});

router.post('/reset-school-password', sharedResetLimiter, resetSchoolPasswordLimiter, async (req, res) => {
  const { token, newPassword } = resetSchoolPasswordSchema.parse(req.body);
  const tokenHash = hashResetToken(token);
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const changed = await runWithPlatformContext(() => transaction(async (client) => {
    const reset = (await client.query(
      `update school_password_resets set used_at = now()
        where token_hash = $1 and used_at is null and expires_at > now()
        returning user_id, school_id`, [tokenHash]
    )).rows[0];
    if (!reset) return false;

    const updated = await client.query(
      `update users u set password_hash = $1
        where u.id = $2 and u.status = 'active'
          and exists (
            select 1 from school_memberships sm
            join schools s on s.id = sm.school_id
            where sm.user_id = u.id and sm.school_id = $3
              and sm.status = 'active' and s.status = 'active'
          )
          and not exists (
            select 1 from platform_admins pa
            where pa.user_id = u.id and pa.status = 'active'
          )`,
      [passwordHash, reset.user_id, reset.school_id]
    );
    if (updated.rowCount !== 1) throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
    await client.query('update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where user_id = $1', [reset.user_id]);

    // Passwords belong to the global user identity, so invalidate every outstanding
    // school reset token for this user after a successful password change.
    await client.query(
      'update school_password_resets set used_at = now() where user_id = $1 and used_at is null',
      [reset.user_id]
    );
    return true;
  }));
  if (!changed) throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
  res.json({ message: 'Your school account password has been reset. You can now sign in.' });
});

router.post('/refresh', sharedRefreshLimiter, refreshLimiter, async (req, res) => {
  const sessionType = req.get('x-nextech-session-type');
  if (!['school_member', 'platform_admin', 'parent'].includes(sessionType)) {
    throw httpError(403, 'A valid account session type is required.');
  }
  if (req.get('x-nextech-refresh') !== '1') {
    clearRefreshCookie(req, res, sessionType);
    throw httpError(403, 'A trusted application refresh request is required.');
  }
  const rawToken = readRefreshCookie(req, sessionType);
  if (!rawToken) {
    clearRefreshCookie(req, res, sessionType);
    throw httpError(401, 'Your session has expired. Sign in again.');
  }

  const rotated = await rotateRefreshSession(rawToken);
  if (rotated.status === 'recently_rotated') {
    res.set('Retry-After', '1');
    throw httpError(409, 'Another tab is renewing this session. Retry shortly.');
  }
  if (rotated.status !== 'rotated') {
    clearRefreshCookie(req, res, sessionType);
    throw httpError(401, 'Your session has expired or was already used. Sign in again.');
  }

  const typeMatches = sessionType === 'parent'
    ? Boolean(rotated.parentId)
    : sessionType === 'school_member'
      ? Boolean(rotated.userId && rotated.schoolId && rotated.membershipId && !rotated.parentId)
      : Boolean(rotated.userId && !rotated.schoolId && !rotated.membershipId && !rotated.parentId);
  if (!typeMatches) {
    await revokeRefreshFamilyById(rotated.familyId);
    clearRefreshCookie(req, res, sessionType);
    throw httpError(401, 'This refresh session belongs to a different account type. Sign in again.');
  }

  let payload;
  let user;
  try {
    if (sessionType === 'parent') {
      const parent = await runWithPlatformContext(() => queryOne(
        `select id, full_name, email, phone, status, email_verified_at
           from parent_accounts where id = $1`,
        [rotated.parentId],
      ));
      if (parent?.status === 'active' && parent.email_verified_at) {
        payload = { sub: parent.id, kind: 'parent' };
        user = { id: parent.id, name: parent.full_name, email: parent.email, phone: parent.phone || '', role: 'parent' };
      }
    } else if (sessionType === 'school_member') {
      const account = await runWithPlatformContext(() => queryOne(
        `select u.id, u.name, u.email, u.phone, u.status,
                u.preferred_language as "preferredLanguage",
                sm.id as "membershipId", sm.role as "membershipRole", sm.status as "membershipStatus",
                s.id as "schoolId", s.school_code as "schoolCode", s.name as "schoolName", s.status as "schoolStatus"
           from users u
           join school_memberships sm on sm.user_id = u.id
           join schools s on s.id = sm.school_id
          where u.id = $1 and sm.id = $2 and sm.school_id = $3
            and not exists (select 1 from platform_admins pa where pa.user_id = u.id and pa.status = 'active')`,
        [rotated.userId, rotated.membershipId, rotated.schoolId],
      ));
      if (account?.status === 'active' && account.membershipStatus === 'active' && account.schoolStatus === 'active') {
        const role = account.membershipRole === 'school_admin' ? 'admin' : account.membershipRole;
        payload = { sub: account.id, role, schoolId: account.schoolId, membershipId: account.membershipId, kind: 'school_member' };
        user = {
          id: account.id, name: account.name, email: account.email, phone: account.phone || '',
          role, membershipRole: account.membershipRole, membershipId: account.membershipId,
          schoolId: account.schoolId, schoolCode: account.schoolCode, schoolName: account.schoolName,
          preferredLanguage: account.preferredLanguage || 'en', isPlatformAdmin: false,
        };
      }
    } else {
      const account = await runWithPlatformContext(() => queryOne(
        `select u.id, u.name, u.email, u.phone, u.status, pa.status as "platformStatus"
           from users u join platform_admins pa on pa.user_id = u.id
          where u.id = $1`,
        [rotated.userId],
      ));
      if (account?.status === 'active' && account.platformStatus === 'active') {
        payload = { sub: account.id, role: 'platform_admin', kind: 'platform_admin' };
        user = { id: account.id, name: account.name, email: account.email, phone: account.phone || '', role: 'platform_admin', isPlatformAdmin: true };
      }
    }
  } catch (error) {
    setRefreshCookie(req, res, rotated.token, sessionType);
    console.error('Refresh account validation failed:', error.message);
    throw httpError(503, 'Your session could not be renewed right now. Please retry.');
  }

  if (!payload) {
    await revokeRefreshFamilyById(rotated.familyId);
    clearRefreshCookie(req, res, sessionType);
    throw httpError(401, 'Your account or school membership is no longer active. Sign in again.');
  }

  setRefreshCookie(req, res, rotated.token, sessionType);
  res.json({ token: createAccessToken(jwt, payload), user });
});

router.post('/logout', async (req, res) => {
  const sessionType = req.get('x-nextech-session-type');
  if (!['school_member', 'platform_admin', 'parent'].includes(sessionType)
      || req.get('x-nextech-refresh') !== '1') {
    throw httpError(403, 'A trusted application logout request is required.');
  }
  const rawToken = readRefreshCookie(req, sessionType);
  if (rawToken) await revokeRefreshFamilyByToken(rawToken);
  clearRefreshCookie(req, res, sessionType);
  res.json({ ok: true });
});

router.get('/me', authenticate, (req, res) => res.json({ user: req.user }));

router.patch('/profile', authenticate, requireNonParentAccount, async (req, res) => {
  const { name, phone } = profileSchema.parse(req.body);
  const profile = await queryOne(
    `update users
        set name = $1, phone = $2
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

router.patch('/language', authenticate, requireNonParentAccount, async (req, res) => {
  if (req.user.isPlatformAdmin) throw httpError(403, 'Platform accounts do not have school language settings.');
  const { preferredLanguage } = languageSchema.parse(req.body);
  await query('update users set preferred_language = $1 where id = $2', [preferredLanguage, req.user.id]);
  res.json({ preferredLanguage });
});



router.post('/change-password', authenticate, requireNonParentAccount, async (req, res) => {
  const { currentPassword, newPassword } = passwordSchema.parse(req.body);
  const account = await queryOne('select password_hash from users where id = $1', [req.user.id]);
  if (!account || !(await bcrypt.compare(currentPassword, account.password_hash))) {
    throw httpError(400, 'Current password is incorrect.');
  }
  const newHash = await bcrypt.hash(newPassword, 10);
  await query('update users set password_hash = $1 where id = $2', [newHash, req.user.id]);
  await query('update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where user_id = $1', [req.user.id]);
  if (!req.user.isPlatformAdmin) await logActivity(req.user, 'Password changed');
  res.json({ ok: true });
});

export default router;
