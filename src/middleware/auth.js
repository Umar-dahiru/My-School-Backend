import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { queryOne, runWithTenantContext, runWithPlatformContext } from '../db.js';
import { httpError } from './errors.js';

/**
 * Revalidates the user and school membership on every request. The school ID
 * comes from a signed token, never from a client-controlled request parameter.
 */
export async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) throw httpError(401, 'Sign in required.');

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    throw httpError(401, 'Session expired. Sign in again.');
  }

  if (payload.kind === 'parent') {
    const parent = await runWithPlatformContext(() => queryOne(
      `select id, full_name, email, phone, status, email_verified_at
         from parent_accounts where id = $1`,
      [payload.sub]
    ));
    if (!parent || parent.status !== 'active' || !parent.email_verified_at) {
      throw httpError(401, 'This parent account is unavailable.');
    }
    return runWithPlatformContext(() => {
      req.user = { id: parent.id, name: parent.full_name, email: parent.email, phone: parent.phone || '', role: 'parent', isParent: true };
      return next();
    });
  }

  if (payload.kind === 'platform_admin') {
    const platformAdmin = await runWithPlatformContext(() => queryOne(
      `select u.id, u.name, u.email, u.phone, u.status,
              pa.status as "platformStatus"
         from users u
         join platform_admins pa on pa.user_id = u.id
        where u.id = $1`,
      [payload.sub]
    ));

    if (!platformAdmin || platformAdmin.status !== 'active' || platformAdmin.platformStatus !== 'active') {
      throw httpError(401, 'This platform account is unavailable.');
    }

    return runWithPlatformContext(() => {
      req.user = { ...platformAdmin, role: 'platform_admin', isPlatformAdmin: true };
      return next();
    });
  }

  if (!payload.schoolId || !payload.membershipId) {
    throw httpError(401, 'This session does not contain a valid school membership. Sign in again.');
  }

  let membership;
  try {
    membership = await runWithTenantContext(payload.schoolId, () => queryOne(
      `select u.id, u.name, u.email, u.phone, u.status,
              u.preferred_language as "preferredLanguage",
              sm.id as "membershipId", sm.school_id as "schoolId",
              sm.role as "membershipRole", sm.status as "membershipStatus",
              s.school_code as "schoolCode", s.name as "schoolName",
              s.status as "schoolStatus"
         from users u
         join school_memberships sm on sm.user_id = u.id
         join schools s on s.id = sm.school_id
        where u.id = $1 and sm.id = $2 and sm.school_id = $3
          and not exists (
            select 1 from platform_admins pa
             where pa.user_id = u.id and pa.status = 'active'
          )`,
      [payload.sub, payload.membershipId, payload.schoolId]
    ));
  } catch (error) {
    // The school membership is revalidated on every API request. A transient
    // database failure must be reported as a retryable dependency outage, not
    // as an invalid session or a generic unhandled server error.
    console.error(JSON.stringify({
      event: 'school_membership_revalidation_failed',
      requestId: req.get('cf-ray') || req.get('x-request-id') || null,
      method: req.method,
      path: req.path,
      code: error.code || null,
      table: error.table || null,
      column: error.column || null,
      constraint: error.constraint || null,
      errorClass: error.name || 'Error',
    }));
    throw httpError(503, 'School access verification is temporarily unavailable. Please retry.');
  }

  if (!membership || membership.status !== 'active' ||
      membership.membershipStatus !== 'active' || membership.schoolStatus !== 'active') {
    throw httpError(401, 'Your school account or membership is unavailable.');
  }

  const user = {
    id: membership.id,
    name: membership.name,
    email: membership.email,
    phone: membership.phone || '',
    role: membership.membershipRole === 'school_admin' ? 'admin' : membership.membershipRole,
    membershipRole: membership.membershipRole,
    membershipId: membership.membershipId,
    schoolId: membership.schoolId,
    schoolCode: membership.schoolCode,
    schoolName: membership.schoolName,
    preferredLanguage: membership.preferredLanguage || 'en',
    isPlatformAdmin: false,
  };

  return runWithTenantContext(membership.schoolId, () => {
    req.user = user;
    return next();
  }, membership.id);
}

// Revalidates a school administrator membership without retaining tenant context
// in the route handler. This is only for narrowly scoped platform-owned account
// actions that must cross from a verified school scope to a global parent record.
export async function authenticateSchoolAdminPlatformAction(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw httpError(401, 'Sign in required.');
  let payload;
  try { payload = jwt.verify(token, config.jwtSecret); }
  catch { throw httpError(401, 'Session expired. Sign in again.'); }
  if (payload.kind === 'parent' || payload.kind === 'platform_admin' || !payload.schoolId || !payload.membershipId) {
    throw httpError(403, 'An active school administrator account is required.');
  }
  let membership;
  try {
    membership = await runWithTenantContext(payload.schoolId, () => queryOne(
      'select u.id, u.name, u.email, u.phone, u.status, sm.id as "membershipId", sm.school_id as "schoolId", sm.role as "membershipRole", sm.status as "membershipStatus", s.status as "schoolStatus" from users u join school_memberships sm on sm.user_id = u.id join schools s on s.id = sm.school_id where u.id = $1 and sm.id = $2 and sm.school_id = $3
          and not exists (select 1 from platform_admins pa where pa.user_id = u.id and pa.status = 'active')',
      [payload.sub, payload.membershipId, payload.schoolId]
    ));
  } catch {
    throw httpError(503, 'School access verification is temporarily unavailable. Please retry.');
  }
  if (!membership || membership.status !== 'active' || membership.membershipStatus !== 'active' || membership.schoolStatus !== 'active') {
    throw httpError(401, 'Your school account or membership is unavailable.');
  }
  if (membership.membershipRole !== 'school_admin') {
    throw httpError(403, 'Only an active school administrator can manage parent accounts.');
  }
  req.user = {
    id: membership.id,
    name: membership.name,
    email: membership.email,
    phone: membership.phone || '',
    role: 'admin',
    membershipRole: membership.membershipRole,
    membershipId: membership.membershipId,
    schoolId: membership.schoolId,
    isPlatformAdmin: false,
  };
  return next();
}

export function requireSchoolMembership(req, _res, next) {
  if (req.user?.isPlatformAdmin || !req.user?.schoolId) {
    return next(httpError(403, 'A school membership is required to access this resource.'));
  }
  return next();
}

/**
 * Academic coordinators are deliberately read-only and confined to academic
 * data belonging to their active school membership.
 */
export const ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES = Object.freeze([
  '/api/classes', '/api/sections', '/api/subjects', '/api/students',
  '/api/assessments', '/api/assignments', '/api/attendance',
  '/api/term-attendance', '/api/exam-papers', '/api/reports',
  '/api/results', '/api/promotions', '/api/grading-config', '/api/school-report',
]);

function isAcademicCoordinatorReadRequest(req) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || '').toUpperCase())) return false;
  const path = String(req.originalUrl || req.url || req.path || '').split('?')[0].replace(/\/+$/, '');
  return ACADEMIC_COORDINATOR_READ_ONLY_PREFIXES.some((prefix) =>
    path === prefix || path.startsWith(prefix + '/'));
}

export function academicCoordinatorReadOnly(req, _res, next) {
  if (req.user?.role !== 'academic_coordinator') return next();
  if (!isAcademicCoordinatorReadRequest(req)) {
    return next(httpError(403, 'Academic coordinators can only view academic records in their own school. Changes are not permitted.'));
  }
  return next();
}

/**
 * Only allow the listed school roles through. Platform administrators use
 * dedicated platform endpoints and are not implicitly school administrators.
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (roles.includes(req.user?.role)) return next();
    if (req.user?.role === 'academic_coordinator' &&
        roles.includes('teacher') && isAcademicCoordinatorReadRequest(req)) return next();
    return next(httpError(403, 'You do not have permission to do this.'));
  };
}

export function adminOnly(req, _res, next) {
  if (req.user?.role === 'academic_coordinator' && isAcademicCoordinatorReadRequest(req)) return next();
  return requireRole('admin')(req, _res, next);
}

export function platformAdminOnly(req, _res, next) {
  if (!req.user?.isPlatformAdmin || req.user?.role !== 'platform_admin') {
    return next(httpError(403, 'Platform administrator access is required.'));
  }
  return next();
}
