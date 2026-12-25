import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { runWithPlatformContext, transaction } from '../db.js';

export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL_DAYS = 7;
const REFRESH_COOKIE_NAMES = Object.freeze({
  school_member: 'nextech_refresh_school',
  platform_admin: 'nextech_refresh_platform',
  parent: 'nextech_refresh_parent',
});
const REFRESH_COOKIE_PATH = '/api/auth';
const REFRESH_COOKIE_MAX_AGE = REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

const hashToken = (value) => createHash('sha256').update(value).digest('hex');

export function createAccessToken(jwt, payload) {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: ACCESS_TOKEN_TTL });
}

function cookieAttributes(req, maxAge) {
  const secure = config.isProduction || req.secure || req.get('x-forwarded-proto') === 'https';
  const attributes = [
    `Path=${REFRESH_COOKIE_PATH}`,
    `Max-Age=${Math.max(0, Math.floor(maxAge / 1000))}`,
    'HttpOnly',
    `SameSite=${secure ? 'None' : 'Lax'}`,
  ];
  if (secure) attributes.push('Secure', 'Partitioned');
  return attributes.join('; ');
}

export function readRefreshCookie(req, sessionType) {
  const cookieName = REFRESH_COOKIE_NAMES[sessionType];
  if (!cookieName) return null;
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== cookieName) continue;
    try { return decodeURIComponent(part.slice(separator + 1).trim()); }
    catch { return null; }
  }
  return null;
}

export function setRefreshCookie(req, res, token, sessionType) {
  const cookieName = REFRESH_COOKIE_NAMES[sessionType];
  if (!cookieName) throw new TypeError('A valid refresh session type is required.');
  const value = `${cookieName}=${encodeURIComponent(token)}; ${cookieAttributes(req, REFRESH_COOKIE_MAX_AGE)}`;
  res.append('Set-Cookie', value);
}

export function clearRefreshCookie(req, res, sessionType) {
  const cookieName = REFRESH_COOKIE_NAMES[sessionType];
  if (!cookieName) return;
  const value = `${cookieName}=; ${cookieAttributes(req, 0)}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  res.append('Set-Cookie', value);
}

export async function createRefreshSession({ userId = null, parentId = null, schoolId = null, membershipId = null }) {
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const familyId = randomUUID();

  await runWithPlatformContext(() => transaction(async (client) => {
    await client.query(
      `insert into auth_refresh_sessions
        (family_id, user_id, parent_id, school_id, membership_id, token_hash, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() + ($7 * interval '1 day'))`,
      [familyId, userId, parentId, schoolId, membershipId, tokenHash, REFRESH_TOKEN_TTL_DAYS],
    );
  }));

  return rawToken;
}

export async function rotateRefreshSession(rawToken) {
  if (!rawToken || rawToken.length > 256) return { status: 'invalid' };
  const tokenHash = hashToken(rawToken);

  return runWithPlatformContext(() => transaction(async (client) => {
    const session = (await client.query(
      `select id, family_id, user_id, parent_id, school_id, membership_id,
              expires_at, revoked_at, replaced_by_hash, last_used_at
         from auth_refresh_sessions
        where token_hash = $1
        for update`,
      [tokenHash],
    )).rows[0];

    if (!session) return { status: 'invalid' };

    if (session.revoked_at) {
      if (session.replaced_by_hash) {
        const lastUsedAt = session.last_used_at ? new Date(session.last_used_at).getTime() : 0;
        if (lastUsedAt && Date.now() - lastUsedAt <= 10_000) {
          return { status: 'recently_rotated', familyId: session.family_id };
        }
        await client.query(
          'update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where family_id = $1',
          [session.family_id],
        );
        return { status: 'reused', familyId: session.family_id };
      }
      return { status: 'invalid' };
    }

    if (new Date(session.expires_at).getTime() <= Date.now()) {
      await client.query(
        'update auth_refresh_sessions set revoked_at = now() where id = $1 and revoked_at is null',
        [session.id],
      );
      return { status: 'expired', familyId: session.family_id };
    }

    const nextToken = randomBytes(32).toString('base64url');
    const nextHash = hashToken(nextToken);
    const updated = await client.query(
      `update auth_refresh_sessions
          set revoked_at = now(), replaced_by_hash = $2, last_used_at = now()
        where id = $1 and revoked_at is null
        returning id`,
      [session.id, nextHash],
    );
    if (updated.rowCount !== 1) return { status: 'invalid' };

    await client.query(
      `insert into auth_refresh_sessions
        (family_id, user_id, parent_id, school_id, membership_id, token_hash, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() + ($7 * interval '1 day'))`,
      [session.family_id, session.user_id, session.parent_id, session.school_id,
        session.membership_id, nextHash, REFRESH_TOKEN_TTL_DAYS],
    );

    return {
      status: 'rotated',
      token: nextToken,
      familyId: session.family_id,
      userId: session.user_id,
      parentId: session.parent_id,
      schoolId: session.school_id,
      membershipId: session.membership_id,
    };
  }));
}

export async function revokeRefreshFamilyByToken(rawToken) {
  if (!rawToken || rawToken.length > 256) return;
  const tokenHash = hashToken(rawToken);
  await runWithPlatformContext(() => transaction(async (client) => {
    const session = (await client.query(
      'select family_id from auth_refresh_sessions where token_hash = $1',
      [tokenHash],
    )).rows[0];
    if (session) {
      await client.query(
        'update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where family_id = $1',
        [session.family_id],
      );
    }
  }));
}

export async function revokeUserRefreshSessions(userId) {
  if (!userId) return;
  await runWithPlatformContext(() => transaction(async (client) => {
    await client.query(
      'update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where user_id = $1',
      [userId],
    );
  }));
}

export async function revokeParentRefreshSessions(parentId) {
  if (!parentId) return;
  await runWithPlatformContext(() => transaction(async (client) => {
    await client.query(
      'update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where parent_id = $1',
      [parentId],
    );
  }));
}

export async function revokeRefreshFamilyById(familyId) {
  if (!familyId) return;
  await runWithPlatformContext(() => transaction(async (client) => {
    await client.query(
      'update auth_refresh_sessions set revoked_at = coalesce(revoked_at, now()) where family_id = $1',
      [familyId],
    );
  }));
}
