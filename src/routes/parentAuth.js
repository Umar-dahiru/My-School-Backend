import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { query, queryOne, transaction, runWithPlatformContext } from '../db.js';
import { httpError } from '../middleware/errors.js';
import { sendBlock, isEmailConfigured } from '../services/email.js';

const router = Router();
const forgotLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const forgotSchema = z.object({ email: z.string().trim().email().transform((value) => value.toLowerCase()) });
const resetSchema = z.object({ token: z.string().min(32).max(256), newPassword: z.string().min(12).max(128) });
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const genericMessage = 'If an active, verified parent account matches that email, a password reset link will be sent shortly.';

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
