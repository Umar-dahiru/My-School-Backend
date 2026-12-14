import { Router } from 'express';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { query, queryOne, transaction, runWithPlatformContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { sendBlock, isEmailConfigured } from '../services/email.js';

const router = Router();
const signupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const verifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const signupSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  phone: z.string().trim().max(40).default(''),
  password: z.string().min(12).max(128),
});
const verifySchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  code: z.string().regex(/^\\d{6}$/),
});
const loginSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});
const DUMMY_PARENT_HASH = '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.';
const forgotLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const forgotSchema = z.object({ email: z.string().trim().email().transform((value) => value.toLowerCase()) });
const resetSchema = z.object({ token: z.string().min(32).max(256), newPassword: z.string().min(12).max(128) });
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const genericMessage = 'If an active, verified parent account matches that email, a password reset link will be sent shortly.';

router.post('/parent-register', signupLimiter, async (req, res) => {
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
      'update parent_email_verifications set used_at = now() where parent_id = $1 and used_at is null',
      [account.id]
    );
    await client.query(
      `insert into parent_email_verifications (parent_id, code_hash, expires_at)
        values ($1, $2, now() + interval '15 minutes')`,
      [account.id, codeHash]
    );
    return account;
  }));

  try {
    const result = await sendBlock({
      fromName: 'Nextech SMS',
      subject: 'Verify your Nextech SMS Parent Portal account',
      text: 'Your Nextech SMS Parent Portal verification code is ' + code + '. It expires in 15 minutes.',
      html: '<p>Your Nextech SMS Parent Portal verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">' + code + '</p><p>This code expires in 15 minutes.</p>',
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

router.post('/parent-verify-email', verifyLimiter, async (req, res) => {
  const { email, code } = verifySchema.parse(req.body);
  const codeHash = hashToken(code);
  const verified = await runWithPlatformContext(() => transaction(async (client) => {
    const parent = (await client.query(
      `select p.id, p.full_name, p.email, p.phone
         from parent_accounts p
         join parent_email_verifications v on v.parent_id = p.id
        where lower(p.email) = $1 and p.status = 'pending'
          and p.email_verified_at is null and v.code_hash = $2
          and v.used_at is null and v.expires_at > now() and v.attempts < 10
        order by v.created_at desc limit 1 for update of v`,
      [email, codeHash]
    )).rows[0];
    if (!parent) {
      await client.query(
        `update parent_email_verifications v set attempts = attempts + 1
          from parent_accounts p where v.parent_id = p.id and lower(p.email) = $1
          and v.used_at is null and v.expires_at > now() and v.attempts < 10`,
        [email]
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

router.post('/parent-login', loginLimiter, async (req, res) => {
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
  const token = jwt.sign({ sub: parent.id, kind: 'parent' }, config.jwtSecret, { expiresIn: config.jwtExpires });
  res.json({ token, user: { id: parent.id, name: parent.full_name, email: parent.email, phone: parent.phone, role: 'parent' } });
});

router.post('/forgot-parent-password', forgotLimiter, async (req, res) => {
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
    const result = await sendBlock({
      fromName: 'Nextech SMS',
      subject: 'Reset your Nextech SMS Parent Portal password',
      text: 'A password reset was requested for your Nextech SMS Parent Portal account. Use this one-time link within 30 minutes:\\n\\n' + resetUrl.toString() + '\\n\\nIf you did not request this, ignore this email.',
      html: '<p>A password reset was requested for your Nextech SMS Parent Portal account.</p><p><a href="' + resetUrl.toString() + '">Reset your password</a></p><p>This one-time link expires in 30 minutes. If you did not request this, ignore this email.</p>',
      recipients: [parent.email],
    });
    if (!result.accepted || result.failures?.length || result.rejected?.length) {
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

router.post('/reset-parent-password', resetLimiter, async (req, res) => {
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
      'update parent_password_resets set used_at = now() where parent_id = $1 and used_at is null',
      [reset.parent_id]
    );
    return true;
  }));
  if (!changed) throw httpError(400, 'This password reset link is invalid or has expired. Request a new link.');
  res.json({ message: 'Your Parent Portal password has been reset. You can now sign in.' });
});

export default router;
