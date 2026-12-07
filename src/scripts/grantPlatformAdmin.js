import { pool } from '../db.js';

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run platform:grant-admin -- existing-user@example.com');
  process.exitCode = 1;
} else {
  try {
    const account = (await pool.query(
      `select id, email, status
         from users
        where lower(email) = $1
        limit 1`,
      [email]
    )).rows[0];

    if (!account) throw new Error('The global user account does not exist. Create the account first.');
    if (account.status !== 'active') throw new Error('The global user account is disabled.');

    await pool.query(
      `insert into platform_admins (user_id, status)
       values ($1, 'active')
       on conflict (user_id) do update set status = 'active'`,
      [account.id]
    );

    await pool.query(
      `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
       values ($1, 'platform_admin.bootstrap_granted', 'user', $1, $2::jsonb)`,
      [account.id, JSON.stringify({ email: account.email })]
    );

    console.log(`Platform administrator access granted to ${account.email}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
