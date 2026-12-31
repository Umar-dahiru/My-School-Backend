import { query, currentTenantId } from '../db.js';

/**
 * Append an activity record. School context is mandatory for school activity
 * records and is supplied by the authenticated request context.
 */
export async function logActivity(user, action, details = '', db = null) {
  const schoolId = user.schoolId || currentTenantId();
  if (!schoolId) {
    throw new Error('Cannot write school activity without a tenant context.');
  }

  const executor = db || { query };
  const isParentActor = user?.isParent === true;
  const actorDetails = isParentActor ? ['parentAccountId=' + user.id, details].filter(Boolean).join('; ') : details;
  await executor.query(
    `insert into activity_logs (school_id, user_id, user_name, role, action, details)
     values ($1, $2, $3, $4, $5, $6)`,
    [schoolId, isParentActor ? null : user.id, user.name, user.membershipRole || user.role || 'parent', action, actorDetails]
  );
}
