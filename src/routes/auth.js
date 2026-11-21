import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { query, queryOne } from '../db.js';
import { authenticate } from '../middleware/auth.js';
import { httpError } from '../middleware/errors.js';
import { logActivity } from '../utils/activity.js';

const router = Router();


// Slow down password guessing: 20 attempts per 15 minutes per address.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const languageSchema = z.object({
  preferredLanguage: z.enum(['en', 'ar']),
});

const passwordSchema = z.object({
  currentPassword: z.string(),
  newPassword: z.string().min(8, 'Use at least 8 characters'),
});

// Used when the email does not exist, so response time stays similar.
const DUMMY_HASH = '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.';


router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);

  const account = await queryOne(
    'select * from users where lower(email) = lower($1)',
    [email]
  );

  const passwordMatches = await bcrypt.compare(
    password,
    account?.password_hash || DUMMY_HASH
  );

  if (!account || !passwordMatches) {
    throw httpError(401, 'Invalid email or password.');
  }

  if (account.status !== 'active') {
    throw httpError(403, 'This account is disabled. Contact the administrator.');
  }

  const user = {
    id: account.id,
    name: account.name,
    role: account.role,
    email: account.email,
    preferredLanguage: account.preferred_language || 'en',
  };

  await logActivity(user, 'Login', 'Signed in');

  const token = jwt.sign(
    { sub: account.id, role: account.role, tokenVersion: Number(account.token_version ?? 0) },
    config.jwtSecret,
    { expiresIn: config.jwtExpires }
  );

  res.json({ token, user });
});


router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});


router.patch('/language', authenticate, async (req, res) => {
  const { preferredLanguage } = languageSchema.parse(req.body);

  await query(
    'update users set preferred_language = $1 where id = $2',
    [preferredLanguage, req.user.id]
  );

  res.json({ preferredLanguage });
});


router.post('/logout', authenticate, async (req, res) => {
  // Revoke all previously issued tokens across restarts and server instances.
  await query('update users set token_version = token_version + 1 where id = $1', [req.user.id]);
  await logActivity(req.user, 'Logout', 'Signed out');

  res.json({ ok: true });
});


router.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = passwordSchema.parse(req.body);

  const account = await queryOne(
    'select password_hash from users where id = $1',
    [req.user.id]
  );

  const matches = await bcrypt.compare(currentPassword, account.password_hash);

  if (!matches) {
    throw httpError(400, 'Current password is incorrect.');
  }

  const newHash = await bcrypt.hash(newPassword, 10);

  // A password change ends all existing sessions on every device.
  await query('update users set password_hash = $1, token_version = token_version + 1 where id = $2', [newHash, req.user.id]);
  await logActivity(req.user, 'Password changed');

  res.json({ ok: true });
});


export default router;
