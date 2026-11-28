import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { queryOne } from '../db.js';
import { httpError } from './errors.js';


/**
 * Require a valid "Authorization: Bearer <token>" header.
 * The user is re-checked in the database on every request,
 * so a disabled account is blocked immediately.
 */
export async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    throw httpError(401, 'Sign in required.');
  }

  let payload;

  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    throw httpError(401, 'Session expired. Sign in again.');
  }

  const user = await queryOne(
    'select id, role, name, email, status, preferred_language as "preferredLanguage" from users where id = $1',
    [payload.sub]
  );

  if (!user || user.status !== 'active') {
    throw httpError(401, 'This account is unavailable.');
  }

  req.user = user;
  next();
}


/**
 * Only allow the listed roles through.
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (roles.includes(req.user.role)) {
      return next();
    }

    return next(httpError(403, 'You do not have permission to do this.'));
  };
}


export const adminOnly = requireRole('admin');
