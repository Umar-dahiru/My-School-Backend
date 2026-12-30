import { canViewClass } from './access.js';

/**
 * Student-photo writes are restricted to school administrators. Teachers may
 * view photos through the separate canViewClass read check, but never write.
 * Parent writes use the dedicated approved-link endpoint in parentAuth.js.
 */
export async function canManageStudentPhoto(user, classId, classAccess = canViewClass) {
  if (!user || user.isParent || user.role === 'parent') return false;
  if (user.role !== 'admin' && user.membershipRole !== 'school_admin') return false;
  return Boolean(await classAccess(user, classId));
}
