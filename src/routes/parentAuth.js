import { Router } from 'express';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { query, queryOne, transaction, runWithPlatformContext, runWithTenantContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { authenticate, authenticateSchoolAdminPlatformAction } from '../middleware/auth.js';
import { resolveSubscriptionAccess } from '../middleware/tierAccess.js';
import { sendBlock, isEmailConfigured } from '../services/email.js';
import { buildParentVerificationEmail, buildParentPasswordResetEmail } from '../services/parentEmailTemplates.js';
import { currentProfilePhotoStorage } from '../utils/profilePhotoStorage.js';
import { currentStudentPhotoStorage } from '../utils/studentPhotoStorage.js';
import { hasActiveFeature } from '../utils/featureAccess.js';
import { FEATURE_KEYS } from '../utils/featureKeys.js';
import { approvedOnly } from '../utils/approval.js';
import { visibleText } from '../utils/richHtml.js';
import { buildBrowserReportPayload, attachReportVerificationUrls } from './reports.js';
import { defaultReportCardSettings } from './reportSettings.js';
import { logActivity } from '../utils/activity.js';
import { assertParentCanAddStudentPhoto, assertParentStudentPhotoEligibility, saveStudentPhotoIfEmpty } from '../utils/parentStudentPhoto.js';
import { FEATURE_TIER_LEVELS } from '../utils/featureAccess.js';
import { clientIpKeyGenerator } from '../utils/clientIp.js';
import { cloudflareRateLimit } from '../utils/cloudflareRateLimit.js';
import { createAccessToken, createRefreshSession, setRefreshCookie } from '../utils/authSessions.js';

const router = Router();

export const PARENT_EMAIL_VERIFICATION_POLICY = Object.freeze({
  expiresMinutes: 10,
  maxAttempts: 3,
});

// Use the edge-provided client IP in Cloudflare Workers. The default Express
// req.ip can resolve to the Worker bridge address and collapse all parents
// into one rate-limit bucket (or fail to distinguish clients).
export const PARENT_AUTH_RATE_LIMIT_OPTIONS = Object.freeze({
  signup: Object.freeze({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
  verify: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
  login: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
  link: Object.freeze({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
  forgot: Object.freeze({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
  reset: Object.freeze({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
  accountChange: Object.freeze({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator }),
});
const signupLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.signup);
const verifyLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.verify);
const loginLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.login);
const parentLinkLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.link);
const signupSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  phone: z.string().trim().max(40).default(''),
  password: z.string().min(12).max(128),
});
const verifySchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  code: z.string().regex(/^\d{6}$/),
});
const parentLinkSchema = z.object({
  schoolCode: z.string().trim().min(2).max(40),
  admissionNumber: z.string().trim().min(1).max(80),
  relationship: z.enum(['Parent', 'Mother', 'Father', 'Guardian']).default('Parent'),
});
const loginSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});
const DUMMY_PARENT_HASH = '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.';
const forgotLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.forgot);
const resetLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.reset);
const parentAccountChangeLimiter = rateLimit(PARENT_AUTH_RATE_LIMIT_OPTIONS.accountChange);
const sharedParentLoginLimiter = cloudflareRateLimit('PARENT_LOGIN_SHARED_LIMITER', 'parent-login');
const sharedParentLinkLimiter = cloudflareRateLimit('PARENT_LOGIN_SHARED_LIMITER', 'parent-school-link');
const sharedParentRecoveryLimiter = cloudflareRateLimit('AUTH_RECOVERY_SHARED_LIMITER', 'parent-recovery');
const sharedParentResetLimiter = cloudflareRateLimit('AUTH_RESET_SHARED_LIMITER', 'parent-reset');
const sharedParentResendVerificationLimiter = cloudflareRateLimit('AUTH_RESET_SHARED_LIMITER', 'parent-resend-verification');
const sharedParentAccountChangeLimiter = cloudflareRateLimit('PARENT_LOGIN_SHARED_LIMITER', 'parent-account-change');
const forgotSchema = z.object({ email: z.string().trim().email().transform((value) => value.toLowerCase()) });
const resetSchema = z.object({ token: z.string().min(32).max(256), newPassword: z.string().min(12).max(128) });
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const genericMessage = 'If an active, verified parent account matches that email, a password reset link will be sent shortly.';

export function isParentLinkVisibleForSubscription(subscription, now = new Date()) {
  const access = resolveSubscriptionAccess(subscription, now);
  if (['read_only', 'suspended'].includes(access.state)) return access.tierLevel >= 1;
  return access.tierLevel >= 2 && ['trial', 'active', 'due_soon', 'grace'].includes(access.state);
}

async function assertParentTier2FeatureAvailable(schoolId) {
  const subscription = await runWithTenantContext(schoolId, () => queryOne(
    `select ss.status, ss.trial_ends_at as "trialEndsAt",
            ss.grace_ends_at as "graceEndsAt", ss.ends_at as "endsAt",
            ss.admin_suspended_at as "adminSuspendedAt",
            t.code as "tierCode", t.availability_status as "tierAvailabilityStatus"
       from school_subscriptions ss
       join tiers t on t.id = ss.tier_id
      where ss.school_id = $1 order by ss.created_at desc limit 1`,
    [schoolId]
  ));
  const access = resolveSubscriptionAccess(subscription);
  if (access.tierLevel < 2 || ['read_only', 'suspended'].includes(access.state)) {
    throw httpError(402, 'This feature is paused. Contact the school.', { code: 'SUBSCRIPTION_FEATURE_PAUSED' });
  }
  return access;
}

export function assertParentProfilePhotoEntitlement({ subscription, allowUploads = true, requireUploadToggle = false, now = new Date() }) {
  const access = resolveSubscriptionAccess(subscription, now);
  if (access.tierLevel < FEATURE_TIER_LEVELS.profile_pictures) {
    throw httpError(402, 'This feature is paused. Contact the school.', { code: 'SUBSCRIPTION_FEATURE_PAUSED' });
  }
  if (['missing', 'ended'].includes(access.state)) {
    throw httpError(402, 'This feature is paused. Contact the school.', { code: 'SUBSCRIPTION_FEATURE_PAUSED' });
  }
  if (!['in_development', 'live'].includes(subscription?.tierAvailabilityStatus)) {
    throw httpError(402, 'Tier 3 parent profile pictures are not enabled for this school yet.');
  }
  if (!access.writeAllowed) {
    throw httpError(402, 'This feature is paused. Contact the school.', { code: 'SUBSCRIPTION_FEATURE_PAUSED' });
  }
  if (requireUploadToggle && !allowUploads) {
    throw httpError(403, 'This school has disabled parent profile picture uploads.');
  }
  return access;
}

async function assertParentProfilePhotoTier3(schoolId, options = {}) {
  const subscription = await runWithTenantContext(schoolId, () => queryOne(
    `select ss.status, ss.trial_ends_at as \"trialEndsAt\",
            ss.grace_ends_at as \"graceEndsAt\", ss.ends_at as \"endsAt\",
            t.code as \"tierCode\", t.availability_status as \"tierAvailabilityStatus\"
       from school_subscriptions ss
       join tiers t on t.id = ss.tier_id
      where ss.school_id = $1
        and ss.status in ('trial', 'active', 'grace')
      order by ss.created_at desc
      limit 1`,
    [schoolId]
  ));
  return assertParentProfilePhotoEntitlement({ subscription, ...options });
}

router.post('/parent-register', sharedParentRecoveryLimiter, signupLimiter, async (req, res) => {
  const input = signupSchema.parse(req.body);
  if (!isEmailConfigured()) throw httpError(503, 'Parent registration email is not configured. Please try again later.');

  const existing = await runWithPlatformContext(() => queryOne(
    'select id, status, email_verified_at from parent_accounts where lower(email) = $1 limit 1',
    [input.email]
  ));
  if (existing?.status === 'active' && existing.email_verified_at) {
    throw httpError(409, 'An account already exists for this email. Sign in or reset your password.');
  }

  const passwordHash = await bcrypt.hash(input.password, 12);
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  const parent = await runWithPlatformContext(() => transaction(async (client) => {
    let account;
    if (existing) {
      account = (await client.query(
        `update parent_accounts set full_name = $1, phone = $2, password_hash = $3,
          status = 'pending', email_verified_at = null, updated_at = now()
          where id = $4 returning id, email`,
        [input.fullName, input.phone, passwordHash, existing.id]
      )).rows[0];
    } else {
      account = (await client.query(
        `insert into parent_accounts (full_name, email, phone, password_hash)
          values ($1, $2, $3, $4) returning id, email`,
        [input.fullName, input.email, input.phone, passwordHash]
      )).rows[0];
    }
    await client.query(
      "update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'signup' and used_at is null",
      [account.id]
    );
    await client.query(
      `insert into parent_email_verifications (parent_id, code_hash, expires_at)
        values ($1, $2, now() + ($3 * interval '1 minute'))`,
      [account.id, codeHash, PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes]
    );
    return account;
  }));

  try {
    const email = buildParentVerificationEmail({ code, expiresMinutes: PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes });
    const result = await sendBlock({
      fromName: 'Nextech SMS',
      ...email,
      recipients: [parent.email],
    });
    if (result.accepted === false || result.failures?.length || result.rejected?.length) {
      throw new Error('The email provider did not accept the verification email.');
    }
  } catch (error) {
    console.error('Parent registration email failed:', error.message);
    await runWithPlatformContext(() => query(
      'update parent_email_verifications set used_at = now() where parent_id = $1 and code_hash = $2 and used_at is null',
      [parent.id, codeHash]
    ));
    throw httpError(502, 'We could not send the verification email. Please try registering again.');
  }
  res.status(201).json({ ok: true, message: 'A verification code has been sent to your email address.' });
});

router.post('/parent-resend-verification', sharedParentResendVerificationLimiter, verifyLimiter, async (req, res) => {
  const input = z.object({ email: z.string().trim().email().max(254).transform(value => value.toLowerCase()) }).parse(req.body);
  const parent = await runWithPlatformContext(() => queryOne(
    'select id, email from parent_accounts where lower(email) = $1 and status = $2 and email_verified_at is null',
    [input.email, 'pending']
  ));
  if (!parent) return res.json({ ok: true, message: 'If the account is waiting for verification, a new code has been sent.' });
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  await runWithPlatformContext(() => transaction(async client => {
    await client.query(
      "update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'signup' and used_at is null",
      [parent.id]
    );
    await client.query(
      "insert into parent_email_verifications (parent_id, code_hash, expires_at, purpose) values ($1, $2, now() + ($3 * interval '1 minute'), 'signup')",
      [parent.id, codeHash, PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes]
    );
  }));
  try {
    const email = buildParentVerificationEmail({ code, expiresMinutes: PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes });
    const result = await sendBlock({ fromName: 'Nextech SMS', ...email, recipients: [parent.email] });
    if (result.accepted === false || result.failures?.length || result.rejected?.length) throw new Error('Email provider rejected the verification email.');
  } catch {
    await runWithPlatformContext(() => query(
      "update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'signup' and code_hash = $2 and used_at is null",
      [parent.id, codeHash]
    ));
    throw httpError(502, 'We could not send a new verification code. Please try again.');
  }
  res.json({ ok: true, message: 'A new verification code has been sent to your email address.' });
});

router.post('/parent-verify-email', sharedParentResetLimiter, verifyLimiter, async (req, res) => {
  const { email, code } = verifySchema.parse(req.body);
  const codeHash = hashToken(code);
  const verified = await runWithPlatformContext(() => transaction(async (client) => {
    const parent = (await client.query(
      `select p.id, p.full_name, p.email, p.phone
         from parent_accounts p
         join parent_email_verifications v on v.parent_id = p.id
        where lower(p.email) = $1 and p.status = 'pending'
          and p.email_verified_at is null and v.code_hash = $2
          and v.purpose = 'signup' and v.used_at is null and v.expires_at > now() and v.attempts < $3
        order by v.created_at desc limit 1 for update of v`,
      [email, codeHash, PARENT_EMAIL_VERIFICATION_POLICY.maxAttempts]
    )).rows[0];
    if (!parent) {
      await client.query(
        `update parent_email_verifications v set attempts = attempts + 1
          from parent_accounts p where v.parent_id = p.id and lower(p.email) = $1
          and v.purpose = 'signup' and v.used_at is null and v.expires_at > now() and v.attempts < $2`,
        [email, PARENT_EMAIL_VERIFICATION_POLICY.maxAttempts]
      );
      return null;
    }
    await client.query('update parent_email_verifications set used_at = now() where parent_id = $1 and used_at is null', [parent.id]);
    await client.query("update parent_accounts set status = 'active', email_verified_at = now(), updated_at = now() where id = $1", [parent.id]);
    return parent;
  }));
  if (!verified) throw httpError(400, 'That verification code is invalid or expired. Request a new code.');
  res.json({ ok: true, message: 'Your email has been verified. You can now sign in.' });
});

router.post('/parent-login', sharedParentLoginLimiter, loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const parent = await runWithPlatformContext(() => queryOne(
    `select id, full_name, email, phone, password_hash, status, email_verified_at
       from parent_accounts where lower(email) = $1 limit 1`,
    [email]
  ));
  const matches = await bcrypt.compare(password, parent?.password_hash || DUMMY_PARENT_HASH);
  if (!parent || !matches || parent.status !== 'active' || !parent.email_verified_at) {
    throw httpError(401, 'Invalid email or password, or the account has not been verified.');
  }
  await runWithPlatformContext(() => query('update parent_accounts set last_sign_in_at = now(), updated_at = now() where id = $1', [parent.id]));
  const token = createAccessToken(jwt, { sub: parent.id, kind: 'parent' });
  const refreshToken = await createRefreshSession({ parentId: parent.id });
  setRefreshCookie(req, res, refreshToken, 'parent');
  res.json({ token, user: { id: parent.id, name: parent.full_name, email: parent.email, phone: parent.phone, role: 'parent' } });
});

async function assertSchoolAdminForParent(req) {
  if (req.user?.isParent || req.user?.membershipRole !== 'school_admin' || req.user?.membershipStatus !== 'active') {
    throw httpError(403, 'Only an active school administrator can manage parent accounts.');
  }
  const schoolId = z.string().uuid().parse(req.user.schoolId);
  const membership = await runWithTenantContext(schoolId, () => queryOne(
    "select 1 from school_memberships where school_id = $1 and user_id = $2 and role = 'school_admin' and status = 'active'",
    [schoolId, req.user.id]
  ));
  if (!membership) throw httpError(403, 'Only an active school administrator can manage parent accounts.');
  return schoolId;
}

async function assertParentLinkedToSchool(schoolId, parentId) {
  const link = await runWithTenantContext(schoolId, () => queryOne(
    'select 1 from parent_student_links where school_id = $1 and parent_id = $2 limit 1',
    [schoolId, parentId]
  ));
  if (!link) throw httpError(404, 'Parent not found in this school.');
}

router.post('/admin-parent-password-reset', authenticateSchoolAdminPlatformAction, async (req, res) => {
  const schoolId = await assertSchoolAdminForParent(req);
  const input = z.object({ parentId: z.string().uuid() }).parse(req.body);
  await assertParentLinkedToSchool(schoolId, input.parentId);
  if (!isEmailConfigured() || !config.frontendUrl) throw httpError(503, 'Password reset email is not available right now.');
  const parent = await runWithPlatformContext(() => queryOne(
    "select id, email from parent_accounts where id = $1 and status = 'active' and email_verified_at is not null",
    [input.parentId]
  ));
  if (!parent) throw httpError(404, 'An active verified parent account was not found.');
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  await runWithPlatformContext(() => transaction(async client => {
    await client.query('update parent_password_resets set used_at = now() where parent_id = $1 and used_at is null', [parent.id]);
    await client.query("insert into parent_password_resets (parent_id, token_hash, expires_at) values ($1, $2, now() + interval '30 minutes')", [parent.id, tokenHash]);
  }));
  const resetUrl = new URL('/parent/reset-password', config.frontendUrl);
  resetUrl.searchParams.set('token', token);
  try {
    const email = buildParentPasswordResetEmail({ resetUrl: resetUrl.toString(), expiresMinutes: 30 });
    const result = await sendBlock({ fromName: 'Nextech SMS', ...email, recipients: [parent.email] });
    if (result.accepted === false || result.failures?.length || result.rejected?.length) throw new Error('Email provider rejected the reset email.');
  } catch {
    await runWithPlatformContext(() => query('update parent_password_resets set used_at = now() where token_hash = $1 and used_at is null', [tokenHash]));
    throw httpError(502, 'We could not send the password reset email. Please try again.');
  }
  await runWithTenantContext(schoolId, () => logActivity(req.user, 'Parent password reset email sent', 'parentId=' + parent.id));
  res.status(202).json({ ok: true, message: 'A password reset email has been sent to the parent.' });
});

router.post('/admin-parent-resend-verification', authenticateSchoolAdminPlatformAction, async (req, res) => {
  const schoolId = await assertSchoolAdminForParent(req);
  const input = z.object({ parentId: z.string().uuid() }).parse(req.body);
  await assertParentLinkedToSchool(schoolId, input.parentId);
  if (!isEmailConfigured()) throw httpError(503, 'Email verification is not available right now.');
  const parent = await runWithPlatformContext(() => queryOne(
    "select id, email from parent_accounts where id = $1 and status = 'pending' and email_verified_at is null",
    [input.parentId]
  ));
  if (!parent) throw httpError(409, 'This parent account is not waiting for email verification.');
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  await runWithPlatformContext(() => transaction(async client => {
    await client.query("update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'signup' and used_at is null", [parent.id]);
    await client.query("insert into parent_email_verifications (parent_id, code_hash, expires_at, purpose) values ($1, $2, now() + ($3 * interval '1 minute'), 'signup')", [parent.id, codeHash, PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes]);
  }));
  try {
    const email = buildParentVerificationEmail({ code, expiresMinutes: PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes });
    const result = await sendBlock({ fromName: 'Nextech SMS', ...email, recipients: [parent.email] });
    if (result.accepted === false || result.failures?.length || result.rejected?.length) throw new Error('Email provider rejected the verification email.');
  } catch {
    await runWithPlatformContext(() => query("update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'signup' and code_hash = $2 and used_at is null", [parent.id, codeHash]));
    throw httpError(502, 'We could not resend the verification email. Please try again.');
  }
  await runWithTenantContext(schoolId, () => logActivity(req.user, 'Parent verification email resent', 'parentId=' + parent.id));
  res.status(202).json({ ok: true, message: 'A new verification email has been sent to the parent.' });
});

router.post('/parent-change-password', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(12).max(128),
  }).parse(req.body);
  const parent = await runWithPlatformContext(() => queryOne(
    'select password_hash from parent_accounts where id = $1 and status = $2',
    [req.user.id, 'active']
  ));
  const matches = await bcrypt.compare(input.currentPassword, parent?.password_hash || DUMMY_PARENT_HASH);
  if (!parent || !matches) throw httpError(401, 'The current password is incorrect.');
  if (input.currentPassword === input.newPassword) throw httpError(400, 'Choose a new password that is different from the current password.');
  const passwordHash = await bcrypt.hash(input.newPassword, 12);
  await runWithPlatformContext(() => transaction(async client => {
    await client.query('update parent_accounts set password_hash = $1, updated_at = now() where id = $2', [passwordHash, req.user.id]);
    await client.query('update auth_refresh_sessions set revoked_at = now() where parent_id = $1 and revoked_at is null', [req.user.id]);
  }));
  res.json({ ok: true, message: 'Your password has been changed. Sign in again with the new password.' });
});

router.post('/parent-update-phone', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({
    currentPassword: z.string().min(1).max(128),
    phone: z.string().trim().max(40),
  }).parse(req.body);
  const parent = await runWithPlatformContext(() => queryOne(
    'select password_hash from parent_accounts where id = $1 and status = $2',
    [req.user.id, 'active']
  ));
  const matches = await bcrypt.compare(input.currentPassword, parent?.password_hash || DUMMY_PARENT_HASH);
  if (!parent || !matches) throw httpError(401, 'The current password is incorrect.');
  await runWithPlatformContext(() => query(
    'update parent_accounts set phone = $1, updated_at = now() where id = $2',
    [input.phone, req.user.id]
  ));
  res.json({ ok: true, phone: input.phone });
});

router.post('/parent-request-email-change', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({
    currentPassword: z.string().min(1).max(128),
    newEmail: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  }).parse(req.body);
  const parent = await runWithPlatformContext(() => queryOne(
    'select password_hash, email from parent_accounts where id = $1 and status = $2',
    [req.user.id, 'active']
  ));
  const matches = await bcrypt.compare(input.currentPassword, parent?.password_hash || DUMMY_PARENT_HASH);
  if (!parent || !matches) throw httpError(401, 'The current password is incorrect.');
  if (input.newEmail === String(parent.email).toLowerCase()) throw httpError(400, 'Enter a different email address.');
  if (!isEmailConfigured()) throw httpError(503, 'Email verification is not available right now. Please try again later.');
  const existing = await runWithPlatformContext(() => queryOne(
    'select id from parent_accounts where lower(email) = $1 and id <> $2 limit 1',
    [input.newEmail, req.user.id]
  ));
  if (existing) throw httpError(409, 'That email address is already used by another parent account.');
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  await runWithPlatformContext(() => transaction(async client => {
    await client.query(
      "update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'email_change' and used_at is null",
      [req.user.id]
    );
    await client.query(
      "insert into parent_email_verifications (parent_id, code_hash, expires_at, purpose, target_email) values ($1, $2, now() + ($3 * interval '1 minute'), 'email_change', $4)",
      [req.user.id, codeHash, PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes, input.newEmail]
    );
  }));
  try {
    const email = buildParentVerificationEmail({ code, expiresMinutes: PARENT_EMAIL_VERIFICATION_POLICY.expiresMinutes });
    const result = await sendBlock({ fromName: 'Nextech SMS', ...email, recipients: [input.newEmail] });
    if (result.accepted === false || result.failures?.length || result.rejected?.length) throw new Error('Email provider rejected the verification email.');
  } catch {
    await runWithPlatformContext(() => query(
      "update parent_email_verifications set used_at = now() where parent_id = $1 and purpose = 'email_change' and code_hash = $2 and used_at is null",
      [req.user.id, codeHash]
    ));
    throw httpError(502, 'We could not send the verification email. Please try again.');
  }
  res.json({ ok: true, message: 'A verification code has been sent to your new email address.' });
});

router.post('/parent-confirm-email-change', authenticate, sharedParentAccountChangeLimiter, parentAccountChangeLimiter, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({ code: z.string().regex(/^\\d{6}$/) }).parse(req.body);
  const codeHash = hashToken(input.code);
  const updated = await runWithPlatformContext(() => transaction(async client => {
    const verification = (await client.query(
      "select id, target_email from parent_email_verifications where parent_id = $1 and purpose = 'email_change' and code_hash = $2 and used_at is null and expires_at > now() and attempts < $3 order by created_at desc limit 1 for update",
      [req.user.id, codeHash, PARENT_EMAIL_VERIFICATION_POLICY.maxAttempts]
    )).rows[0];
    if (!verification) {
      await client.query(
        "update parent_email_verifications set attempts = attempts + 1 where parent_id = $1 and purpose = 'email_change' and used_at is null and expires_at > now() and attempts < $2",
        [req.user.id, PARENT_EMAIL_VERIFICATION_POLICY.maxAttempts]
      );
      return null;
    }
    const account = await client.query(
      'update parent_accounts set email = $1, email_verified_at = now(), updated_at = now() where id = $2 and not exists (select 1 from parent_accounts other where lower(other.email) = lower($1) and other.id <> $2) returning email',
      [verification.target_email, req.user.id]
    );
    if (!account.rows[0]) throw httpError(409, 'That email address is no longer available. Request a code for another address.');
    await client.query('update parent_email_verifications set used_at = now() where id = $1', [verification.id]);
    return account.rows[0];
  }));
  if (!updated) throw httpError(400, 'That verification code is invalid or expired. Request a new code.');
  res.json({ ok: true, email: updated.email, message: 'Your email address has been updated.' });
});

const schoolDirectoryLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: clientIpKeyGenerator });

router.get('/public-schools', schoolDirectoryLimiter, async (req, res) => {
  const input = z.object({
    search: z.string().trim().max(100).default(''),
    limit: z.coerce.number().int().min(1).max(30).default(20),
  }).parse(req.query);
  if (input.search && input.search.length < 2) {
    throw httpError(400, 'Enter at least two characters to search schools.');
  }
  const result = await runWithPlatformContext(() => query(
    `select s.id, s.name as "schoolName", s.school_code as "schoolCode",
            coalesce(nullif(st.short_name, ''), s.name) as "shortName",
            coalesce(st.address, '') as address
       from schools s
       left join settings st on st.school_id = s.id
      where s.status = 'active'
        and s.public_directory_enabled = true
        and ($1 = '' or s.name ilike '%' || $1 || '%'
             or coalesce(st.short_name, '') ilike '%' || $1 || '%'
             or coalesce(st.address, '') ilike '%' || $1 || '%')
      order by s.name
      limit $2`,
    [input.search, input.limit]
  ));
  res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
  res.json({ data: result.rows });
});

router.post('/parent-school-link', authenticate, sharedParentLinkLimiter, parentLinkLimiter, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = parentLinkSchema.parse(req.body);
  const parent = await runWithPlatformContext(() => queryOne(
    "select id, email, phone from parent_accounts where id = $1 and status = 'active' and email_verified_at is not null",
    [req.user.id]
  ));
  if (!parent) throw httpError(401, 'Your parent account is unavailable.');

  const school = await runWithPlatformContext(() => queryOne(
    "select id, name, school_code from schools where upper(school_code) = upper($1) and status = 'active' limit 1",
    [input.schoolCode]
  ));
  if (!school) throw httpError(404, 'We could not find an active school with that code.');

  const result = await runWithTenantContext(school.id, async () => {
    const subscription = await queryOne(
      `select ss.status, ss.trial_ends_at as "trialEndsAt",
              ss.grace_ends_at as "graceEndsAt", ss.ends_at as "endsAt",
            ss.admin_suspended_at as "adminSuspendedAt", ss.admin_suspended_at as "adminSuspendedAt",
            t.code as "tierCode"
         from school_subscriptions ss
         join tiers t on t.id = ss.tier_id
        where ss.school_id = $1
          and ss.status in ('trial', 'active', 'grace')
        order by ss.created_at desc
        limit 1`,
      [school.id]
    );
    const access = resolveSubscriptionAccess(subscription);
    if (!['trial', 'active'].includes(access.state) || access.tierLevel < 2 || !access.writeAllowed) {
      throw httpError(402, 'This school needs an active Tier 2 subscription to use the Parent Portal.');
    }

    const student = await queryOne(
      `select id, guardian_email, guardian_phone
         from students
        where school_id = $1 and lower(admission_no) = lower($2) and status = 'Active'
        limit 1`,
      [school.id, input.admissionNumber]
    );
    if (!student) throw httpError(404, 'The admission number was not found at this school.');
    const emailMatches = Boolean(student.guardian_email) &&
      student.guardian_email.trim().toLowerCase() === parent.email.trim().toLowerCase();
    const phoneDigits = (value) => String(value || '').replace(/\D/g, '');
    const parentPhone = phoneDigits(parent.phone);
    const guardianPhone = phoneDigits(student.guardian_phone);
    const phoneMatches = parentPhone.length >= 10 && guardianPhone.length >= 10 &&
      (parentPhone.endsWith(guardianPhone.slice(-10)) || guardianPhone.endsWith(parentPhone.slice(-10)));
    if (!emailMatches && !phoneMatches) {
      throw httpError(403, 'Your email or phone does not match the guardian contact recorded by this school. Contact the school to update its records.');
    }

    return queryOne(
      `insert into parent_student_links (school_id, student_id, parent_id, relationship, status, requested_at, reviewed_at, reviewed_by, review_note)
        values ($1, $2, $3, $4, 'pending', now(), null, null, null)
        on conflict (school_id, student_id, parent_id)
        do update set relationship = excluded.relationship, status = 'pending',
          requested_at = now(), reviewed_at = null, reviewed_by = null, review_note = null
          where parent_student_links.status in ('pending', 'unlinked')
        returning id, status, requested_at as "requestedAt"`,
      [school.id, student.id, parent.id, input.relationship]
    );
  });
  if (!result) throw httpError(409, 'A decision already exists for this child. Contact the school if the link needs to be changed.');
  res.status(201).json({ ...result, school: { id: school.id, name: school.name, schoolCode: school.school_code } });
});

router.get('/parent-school-links', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const links = await runWithPlatformContext(() => query(
    `select l.id, l.school_id as "schoolId", s.name as "schoolName",
            s.school_code as "schoolCode", l.student_id as "studentId",
            st.full_name as "studentName", st.admission_no as "admissionNumber",
            c.name as "className", l.relationship, l.status,
            l.requested_at as "requestedAt", l.reviewed_at as "reviewedAt",
            l.review_note as "reviewNote",
            subscription.status as "subscriptionStatus",
            subscription.trial_ends_at as "trialEndsAt",
            subscription.grace_ends_at as "graceEndsAt",
            subscription.ends_at as "endsAt",
            subscription.admin_suspended_at as "adminSuspendedAt",
            subscription.tier_code as "tierCode",
            subscription.tier_availability_status as "tierAvailabilityStatus",
            coalesce((select st.allow_parent_profile_photos from settings st where st.school_id = l.school_id), false) as "allowParentProfilePhotos",
            exists (select 1 from parent_school_profiles psp where psp.school_id = l.school_id and psp.parent_id = l.parent_id and psp.profile_photo_path is not null) as "hasProfilePhoto"
       from parent_student_links l
       join schools s on s.id = l.school_id
       join students st on st.id = l.student_id and st.school_id = l.school_id
       left join classes c on c.id = st.class_id and c.school_id = l.school_id
      left join lateral (
        select ss.status, ss.trial_ends_at, ss.grace_ends_at, ss.ends_at,
               ss.admin_suspended_at, t.code as tier_code,
               t.availability_status as tier_availability_status
          from school_subscriptions ss
          join tiers t on t.id = ss.tier_id
         where ss.school_id = l.school_id
         order by ss.created_at desc
         limit 1
      ) subscription on true
      where l.parent_id = $1
      order by l.requested_at desc`,
    [req.user.id]
  ));
  const visibleLinks = links.rows
    .filter((link) => isParentLinkVisibleForSubscription({
      status: link.subscriptionStatus,
      trialEndsAt: link.trialEndsAt,
      graceEndsAt: link.graceEndsAt,
      endsAt: link.endsAt,
      tierCode: link.tierCode,
      adminSuspendedAt: link.adminSuspendedAt,
    }))
    .map(({ subscriptionStatus, trialEndsAt, graceEndsAt, endsAt, adminSuspendedAt, tierCode, tierAvailabilityStatus, ...link }) => link);
  res.json({ data: visibleLinks });
});

router.post('/forgot-parent-password', sharedParentRecoveryLimiter, forgotLimiter, async (req, res) => {
  const { email } = forgotSchema.parse(req.body);
  if (!isEmailConfigured() || !config.frontendUrl) {
    console.error('Parent password recovery unavailable: email provider or FRONTEND_URL is not configured.');
    return res.json({ message: genericMessage });
  }

  const parent = await runWithPlatformContext(() => queryOne(
    `select id, email from parent_accounts
      where lower(email) = $1 and status = 'active' and email_verified_at is not null
      limit 1`, [email]
  ));
  if (!parent) return res.json({ message: genericMessage });

  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  await runWithPlatformContext(() => transaction(async (client) => {
    await client.query(
      'update parent_password_resets set used_at = now() where parent_id = $1 and used_at is null',
      [parent.id]
    );
    await client.query(
      "insert into parent_password_resets (parent_id, token_hash, expires_at) values ($1, $2, now() + interval '30 minutes')",
      [parent.id, tokenHash]
    );
  }));

  const resetUrl = new URL('/parent/reset-password', config.frontendUrl);
  resetUrl.searchParams.set('token', token);
  try {
    const email = buildParentPasswordResetEmail({ resetUrl: resetUrl.toString(), expiresMinutes: 30 });
    const result = await sendBlock({
      fromName: 'Nextech SMS',
      ...email,
      recipients: [parent.email],
    });
    if (result.accepted === false || result.failures?.length || result.rejected?.length) {
      throw new Error('The email provider did not accept the parent password reset email.');
    }
  } catch (error) {
    console.error('Parent password reset email delivery failed:', error.message);
    await runWithPlatformContext(() => query(
      'update parent_password_resets set used_at = now() where token_hash = $1 and used_at is null',
      [tokenHash]
    ));
    throw httpError(502, 'We could not confirm that the reset email was accepted. Please try again later.');
  }

  return res.json({ message: 'Password reset email accepted by the email provider.', deliveryAccepted: true, provider: config.email.provider });
});

router.post('/reset-parent-password', sharedParentResetLimiter, resetLimiter, async (req, res) => {
  const { token, newPassword } = resetSchema.parse(req.body);
  const tokenHash = hashToken(token);
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const changed = await runWithPlatformContext(() => transaction(async (client) => {
    const reset = (await client.query(
      `update parent_password_resets set used_at = now()
        where token_hash = $1 and used_at is null and expires_at > now()
        returning parent_id`, [tokenHash]
    )).rows[0];
    if (!reset) return false;

    const updated = await client.query(
      "update parent_accounts set password_hash = $1, updated_at = now() where id = $2 and status = 'active' and email_verified_at is not null",
      [passwordHash, reset.parent_id]
    );
    if (updated.rowCount !== 1) {
      throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
    }
    await client.query(
      'update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where parent_id = $1',
      [reset.parent_id],
    );
    await client.query(
      'update parent_password_resets set used_at = now() where parent_id = $1 and used_at is null',
      [reset.parent_id]
    );
    return true;
  }));
  if (!changed) throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
  res.json({ message: 'Your Parent Portal password has been reset. You can now sign in.' });
});


const parentProfilePhotoSchema = z.object({
  schoolId: z.string().uuid(),
  dataUrl: z.string().min(1).max(140_000).optional(),
});

function parentPhotoStorage() {
  const storage = currentProfilePhotoStorage();
  if (!storage) throw httpError(503, 'Profile photo storage is not configured. Please contact the school administrator.');
  return storage;
}

function decodeParentJpeg(dataUrl) {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl || '');
  if (!match) throw httpError(400, 'Upload a JPEG profile picture.');
  let binary;
  try { binary = atob(match[1]); } catch { throw httpError(400, 'The uploaded picture is not valid JPEG data.'); }
  if (!binary || binary.length > 100 * 1024) throw httpError(413, 'Profile pictures must be 100 KB or smaller.');
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw httpError(400, 'The uploaded file is not a valid JPEG image.');
  }
  return bytes;
}

function encodeParentJpeg(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return 'data:image/jpeg;base64,' + btoa(binary);
}

async function assertParentPhotoSchool(parentId, schoolId) {
  const link = await runWithPlatformContext(() => queryOne(
    "select 1 from parent_student_links where school_id = $1 and parent_id = $2 and status = 'approved' limit 1",
    [schoolId, parentId]
  ));
  if (!link) throw httpError(403, 'An approved parent link to this school is required.');
}

function decodeParentStudentJpeg(dataUrl) {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl || '');
  if (!match) throw httpError(400, 'Upload a JPEG passport photo.');
  let binary;
  try { binary = atob(match[1]); } catch { throw httpError(400, 'The uploaded photo is not valid JPEG data.'); }
  if (!binary || binary.length > 200 * 1024) throw httpError(413, 'The compressed photo must be 200 KB or smaller.');
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw httpError(400, 'The uploaded file is not a valid JPEG image.');
  }
  return bytes;
}

function parentStudentStorage() {
  const value = currentStudentPhotoStorage();
  if (!value) throw httpError(503, 'Student photo storage is not configured. Please contact the school.');
  return value;
}

async function assertParentStudentPhotoAccess(parentId, schoolId, studentId) {
  const link = await runWithTenantContext(schoolId, () => queryOne(
    "select 1 from parent_student_links where school_id = $1 and parent_id = $2 and student_id = $3 and status = 'approved' limit 1",
    [schoolId, parentId, studentId]
  ));
  const enabled = await runWithTenantContext(schoolId, () => hasActiveFeature('student_passport_photos'));
  assertParentStudentPhotoEligibility({ isParent: true, approvedLink: Boolean(link), featureEnabled: enabled });
  return { approvedLink: Boolean(link), featureEnabled: enabled };
}

router.get('/parent-students', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const schoolId = z.string().uuid().parse(req.query.schoolId);
  const canManageStudentPhotos = await runWithTenantContext(schoolId, () => hasActiveFeature('student_passport_photos'));
  const children = await runWithTenantContext(schoolId, () => query(
    `select s.id, s.full_name as name, s.admission_no as "admissionNumber",
            s.photo_path is not null as "hasPhoto", c.name as "className"
       from parent_student_links l
       join students s on s.school_id = l.school_id and s.id = l.student_id
       left join classes c on c.school_id = s.school_id and c.id = s.class_id
      where l.school_id = $1 and l.parent_id = $2 and l.status = 'approved'
      order by s.full_name`,
    [schoolId, req.user.id]
  ));
  return res.json({ data: children.rows.map(child => ({ ...child, canAddPhoto: canManageStudentPhotos })) });
});

router.get('/parent-students/:studentId/photo', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const schoolId = z.string().uuid().parse(req.query.schoolId);
  const studentId = z.string().uuid().parse(req.params.studentId);
  await assertParentStudentPhotoAccess(req.user.id, schoolId, studentId);
  const student = await runWithTenantContext(schoolId, () => queryOne(
    'select photo_path as "photoPath" from students where school_id = $1 and id = $2',
    [schoolId, studentId]
  ));
  if (!student) throw httpError(404, 'Student not found.');
  if (!student.photoPath) throw httpError(404, 'This student has no passport photo.');
  let bytes;
  try { bytes = await parentStudentStorage().get(student.photoPath); }
  catch (error) {
    console.error('Parent student photo KV read failed:', error.message);
    throw httpError(503, 'Student photo storage is temporarily unavailable.');
  }
  if (!bytes) throw httpError(404, 'The saved student photo is no longer available.');
  res.set('Cache-Control', 'private, no-store');
  res.set('Vary', 'Authorization');
  res.set('X-Content-Type-Options', 'nosniff');
  return res.json({ dataUrl: encodeParentJpeg(bytes) });
});

router.post('/parent-students/:studentId/photo', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({ schoolId: z.string().uuid(), dataUrl: z.string().min(1).max(280_000) }).parse(req.body);
  const studentId = z.string().uuid().parse(req.params.studentId);
  const photoEligibility = await assertParentStudentPhotoAccess(req.user.id, input.schoolId, studentId);
  const student = await runWithTenantContext(input.schoolId, () => queryOne(
    'select id, photo_path as "photoPath" from students where school_id = $1 and id = $2',
    [input.schoolId, studentId]
  ));
  if (!student) throw httpError(404, 'Student not found.');
  assertParentCanAddStudentPhoto({ isParent: true, ...photoEligibility, photoExists: Boolean(student.photoPath) });
  const bytes = decodeParentStudentJpeg(input.dataUrl);
  const path = 'photos/' + input.schoolId + '/' + studentId + '-' + randomBytes(8).toString('hex') + '.jpg';
  const storage = parentStudentStorage();
  let wonRace;
  try {
    wonRace = await saveStudentPhotoIfEmpty({
      storage,
      path,
      bytes,
      updatePhotoPath: () => runWithTenantContext(input.schoolId, () => queryOne(
        'update students set photo_path = $1 where school_id = $2 and id = $3 and photo_path is null returning id',
        [path, input.schoolId, studentId]
      )),
    });
  } catch (error) {
    console.error('Parent student photo save failed:', error.message);
    throw httpError(503, 'Student photo storage is temporarily unavailable.');
  }
  if (!wonRace) throw httpError(409, 'A photo has already been added. Contact the school to change this photo.');
  await runWithTenantContext(input.schoolId, () => logActivity(
    { id: req.user.id, name: req.user.name, role: 'parent', schoolId: input.schoolId },
    'Student passport photo added by parent',
    studentId
  ));
  res.set('Cache-Control', 'private, no-store');
  res.set('Vary', 'Authorization');
  return res.json({ ok: true, hasPhoto: true, dataUrl: input.dataUrl });
});

router.get('/parent-profile-photo', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const schoolId = z.string().uuid().parse(req.query.schoolId);
  await assertParentPhotoSchool(req.user.id, schoolId);
  await assertParentProfilePhotoTier3(schoolId);
  const profile = await runWithPlatformContext(() => queryOne(
    'select profile_photo_path as "photoPath" from parent_school_profiles where school_id = $1 and parent_id = $2',
    [schoolId, req.user.id]
  ));
  if (!profile?.photoPath) throw httpError(404, 'No profile picture is set for this school.');
  let bytes;
  try { bytes = await parentPhotoStorage().get(profile.photoPath); }
  catch (error) {
    console.error('Parent profile photo KV read failed:', error.message);
    throw httpError(503, 'Profile photo storage is temporarily unavailable.');
  }
  if (!bytes) throw httpError(404, 'The saved profile picture is no longer available.');
  res.set('Cache-Control', 'private, max-age=60, must-revalidate');
  res.set('Vary', 'Authorization');
  res.set('X-Content-Type-Options', 'nosniff');
  return res.json({ dataUrl: encodeParentJpeg(bytes) });
});

router.post('/parent-profile-photo', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = parentProfilePhotoSchema.parse(req.body);
  if (!input.dataUrl) throw httpError(400, 'Choose a profile picture.');
  await assertParentPhotoSchool(req.user.id, input.schoolId);
  const setting = await runWithPlatformContext(() => queryOne(
    'select allow_parent_profile_photos as "allowed" from settings where school_id = $1',
    [input.schoolId]
  ));
  await assertParentProfilePhotoTier3(input.schoolId, { allowUploads: Boolean(setting?.allowed), requireUploadToggle: true });
  const bytes = decodeParentJpeg(input.dataUrl);
  const existingProfile = await runWithPlatformContext(() => queryOne(
    'select profile_photo_path as "photoPath" from parent_school_profiles where school_id = $1 and parent_id = $2',
    [input.schoolId, req.user.id]
  ));
  const path = 'profiles/' + input.schoolId + '/parent' + req.user.id + '.jpg';
  try { await parentPhotoStorage().save({ path, bytes }); }
  catch (error) {
    console.error('Parent profile photo KV save failed:', error.message);
    throw httpError(503, 'Profile photo storage is temporarily unavailable.');
  }
  await runWithPlatformContext(() => query(
    `insert into parent_school_profiles (school_id, parent_id, profile_photo_path)
     values ($1, $2, $3)
     on conflict (school_id, parent_id) do update
       set profile_photo_path = excluded.profile_photo_path, updated_at = now()`,
    [input.schoolId, req.user.id, path]
  ));
  await runWithTenantContext(input.schoolId, () => logActivity(
    { id: req.user.id, name: req.user.name, role: 'parent', schoolId: input.schoolId },
    existingProfile?.photoPath ? 'Parent profile picture changed' : 'Parent profile picture added',
    req.user.id
  ));
  res.set('Cache-Control', 'private, no-store');
  res.set('Vary', 'Authorization');
  return res.json({ ok: true, hasPhoto: true, dataUrl: input.dataUrl });
});

router.delete('/parent-profile-photo', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const schoolId = z.string().uuid().parse(req.query.schoolId);
  await assertParentPhotoSchool(req.user.id, schoolId);
  await assertParentProfilePhotoTier3(schoolId);
  const profile = await runWithPlatformContext(() => queryOne(
    'select profile_photo_path as "photoPath" from parent_school_profiles where school_id = $1 and parent_id = $2',
    [schoolId, req.user.id]
  ));
  await runWithPlatformContext(() => query(
    'update parent_school_profiles set profile_photo_path = null, updated_at = now() where school_id = $1 and parent_id = $2',
    [schoolId, req.user.id]
  ));
  if (profile?.photoPath) {
    try { await parentPhotoStorage().delete(profile.photoPath); }
    catch (error) {
      console.error('Parent profile photo KV delete failed:', error.message);
      throw httpError(503, 'Your profile picture was cleared, but stored-file cleanup is pending. Please contact the school administrator.');
    }
  }
  await runWithTenantContext(schoolId, () => logActivity(
    { id: req.user.id, name: req.user.name, role: 'parent', schoolId },
    'Parent profile picture removed',
    req.user.id
  ));
  return res.json({ ok: true, hasPhoto: false });
});


async function getApprovedParentChild(parentId, schoolId, studentId) {
  const safeStudentId = z.string().uuid().parse(studentId);
  const child = await queryOne(
    'select s.id, s.full_name as name, s.class_id as "classId", c.name as "className", c.level from parent_student_links l join students s on s.school_id = l.school_id and s.id = l.student_id left join classes c on c.school_id = s.school_id and c.id = s.class_id where l.school_id = $1 and l.parent_id = $2 and l.student_id = $3 and l.status = $4',
    [schoolId, parentId, safeStudentId, 'approved']
  );
  if (!child) throw httpError(404, 'This child is not linked to your account in this school.');
  return child;
}

router.get('/parent-students/:studentId/notices', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({ schoolId: z.string().uuid() }).parse(req.query);
  const data = await runWithTenantContext(input.schoolId, async () => {
    await assertParentTier2FeatureAvailable(input.schoolId);
    const child = await getApprovedParentChild(req.user.id, input.schoolId, req.params.studentId);
    const { rows } = await query(
      "select a.id, a.title, a.body, a.audience, a.pinned, a.created_at as \"createdAt\", a.expires_at as \"expiresAt\", c.name as \"className\" from announcements a left join classes c on c.school_id = a.school_id and c.id = a.class_id where a.school_id = $1 and (a.expires_at is null or a.expires_at > now()) and (a.audience = 'parents_all' or (a.audience = 'parents_level' and a.level = $2) or (a.audience = 'parents_class' and a.class_id = $3)) order by a.pinned desc, a.created_at desc limit 100",
      [input.schoolId, child.level, child.classId]
    );
    return rows.map(row => ({ ...row, body: visibleText(row.body || '') }));
  });
  res.json({ data });
});

router.get('/parent-students/:studentId/attendance', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({ schoolId: z.string().uuid() }).parse(req.query);
  const data = await runWithTenantContext(input.schoolId, async () => {
    await assertParentTier2FeatureAvailable(input.schoolId);
    const child = await getApprovedParentChild(req.user.id, input.schoolId, req.params.studentId);
    if (!(await hasActiveFeature(FEATURE_KEYS.ATTENDANCE))) {
      return { available: false, reason: 'not_in_plan', child: { id: child.id, name: child.name, className: child.className } };
    }
    const period = await queryOne(
      'select s.academic_year as "academicYear", s.current_term as term, rp.term_begins as "termBegins", rp.school_closes as "schoolCloses" from settings s left join report_periods rp on rp.school_id = $1 and rp.academic_year = s.academic_year and rp.term = s.current_term where s.school_id = $1',
      [input.schoolId]
    );
    if (!period?.termBegins || !period?.schoolCloses) {
      return { available: false, reason: 'dates_not_set', child: { id: child.id, name: child.name, className: child.className }, period };
    }
    const totals = await queryOne(
      "select count(*) filter (where status = 'present')::int as present, count(*) filter (where status = 'absent')::int as absent, count(*) filter (where status = 'late')::int as late, count(*) filter (where status = 'excused')::int as excused from attendance where school_id = $1 and student_id = $2 and attendance_date between $3 and $4",
      [input.schoolId, child.id, period.termBegins, period.schoolCloses]
    );
    const counted = totals.present + totals.absent + totals.late;
    return {
      available: true,
      child: { id: child.id, name: child.name, className: child.className },
      period,
      ...totals,
      attendanceRate: counted ? Math.round(((totals.present + totals.late) / counted) * 100) : null,
    };
  });
  res.json({ data });
});

router.get('/parent-students/:studentId/results/periods', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({ schoolId: z.string().uuid() }).parse(req.query);
  const data = await runWithTenantContext(input.schoolId, async () => {
    await getApprovedParentChild(req.user.id, input.schoolId, req.params.studentId);
    const settings = await queryOne('select require_approval as "requireApproval" from settings where school_id = $1', [input.schoolId]);
    const { rows } = await query(
      "select distinct a.class_id as \"classId\", c.name as \"className\", a.academic_year as year, a.term from assessments a left join classes c on c.school_id = a.school_id and c.id = a.class_id where a.school_id = $1 and a.student_id = $2 and " + approvedOnly('a', '$3') + " order by a.academic_year desc, case a.term when 'Third Term' then 3 when 'Second Term' then 2 else 1 end desc",
      [input.schoolId, req.params.studentId, Boolean(settings?.requireApproval)]
    );
    return rows;
  });
  res.json({ data });
});

router.get('/parent-students/:studentId/results', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({
    schoolId: z.string().uuid(),
    classId: z.string().uuid(),
    year: z.string().trim().min(4).max(20),
    term: z.enum(['First Term', 'Second Term', 'Third Term']),
  }).parse(req.query);
  const data = await runWithTenantContext(input.schoolId, async () => {
    await getApprovedParentChild(req.user.id, input.schoolId, req.params.studentId);
    const payload = await buildBrowserReportPayload(input.classId, input.year, input.term);
    const student = payload.students.find(item => item.student.id === req.params.studentId);
    if (!student) throw httpError(404, 'No published result is available for this child and term.');
    const savedSettings = await queryOne('select settings from report_card_settings where school_id = $1', [input.schoolId]);
    const reportCardSettings = savedSettings?.settings || defaultReportCardSettings([payload.meta.class.level]);
    const qrAllowed = Boolean(reportCardSettings?.show?.verificationQr)
      && await hasActiveFeature(FEATURE_KEYS.RESULT_QR_VERIFICATION);
    if (qrAllowed) {
      await attachReportVerificationUrls([student], {
        classId: input.classId,
        year: input.year,
        term: input.term,
        schoolName: payload.meta.school.name,
        className: payload.meta.class.name,
        baseUrl: config.frontendUrl || (req.protocol + '://' + req.get('host')),
      });
    }
    return { student, meta: payload.meta, reportCardSettings, qrAvailable: qrAllowed };
  });
  res.json({ data });
});

router.get('/parent-school-info', authenticate, async (req, res) => {
  if (!req.user?.isParent) throw httpError(403, 'A Parent Portal account is required.');
  const input = z.object({ schoolId: z.string().uuid() }).parse(req.query);
  const data = await runWithTenantContext(input.schoolId, async () => {
    const link = await queryOne(
      "select 1 from parent_student_links where school_id = $1 and parent_id = $2 and status = 'approved' limit 1",
      [input.schoolId, req.user.id]
    );
    if (!link) throw httpError(404, 'This school is not linked to your Parent Portal account.');
    const [school, contact] = await Promise.all([
      queryOne('select school_name as "schoolName", short_name as "shortName", address, principal, academic_year as "academicYear", current_term as "currentTerm" from settings where school_id = $1', [input.schoolId]),
      queryOne('select phone, email, motto from report_header where school_id = $1', [input.schoolId]),
    ]);
    const term = school ? await queryOne(
      'select term_begins as "termBegins", school_closes as "schoolCloses", next_term_begins as "nextTermBegins", notice from report_periods where school_id = $1 and academic_year = $2 and term = $3',
      [input.schoolId, school.academicYear, school.currentTerm]
    ) : null;
    return { school, contact, term };
  });
  res.json({ data });
});

export default router;
