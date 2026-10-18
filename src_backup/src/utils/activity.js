import { pool } from '../db.js';


/**
 * Write one line to the activity log.
 * Pass a transaction client as the last argument to log inside a transaction.
 */
export async function logActivity(user, action, details = '', db = pool) {
  await db.query(
    `insert into activity_logs (user_id, user_name, role, action, details)
     values ($1, $2, $3, $4, $5)`,
    [user.id, user.name, user.role, action, details]
  );
}
