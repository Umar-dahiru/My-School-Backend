import { httpError } from '../middleware/errors.js';

/**
 * Platform administrator identities are global and must not be assigned a
 * school-scoped administrator or teacher membership.
 */
export async function assertNotActivePlatformAdmin(client, userId) {
  const result = await client.query(
    `select user_id
       from platform_admins
      where user_id = $1 and status = 'active'
      limit 1`,
    [userId]
  );

  if (result.rowCount) {
    throw httpError(409, 'A platform administrator account cannot also be assigned a school membership.');
  }
}

/**
 * A global platform administrator must not retain a school membership.
 * This guard is used by the one-time platform-admin bootstrap command.
 */
export async function assertNoSchoolMembership(client, userId) {
  const result = await client.query(
    'select id from school_memberships where user_id = $1 limit 1',
    [userId]
  );
  if (result.rowCount) {
    throw new Error('Remove all school memberships before granting platform administrator access.');
  }
}
