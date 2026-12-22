import { canViewClass } from './access.js';

/**
 * Parents never manage student photos. School admins are granted access by
 * canViewClass; teachers must have an active assignment to the student's class.
 */
export async function canManageStudentPhoto(user, classId, classAccess = canViewClass) {
  if (!user || user.isParent || user.role === 'parent') return false;
  return Boolean(await classAccess(user, classId));
}
