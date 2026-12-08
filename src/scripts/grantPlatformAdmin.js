import { pool, transaction } from '../db.js';
import { assertNoSchoolMembership } from '../utils/membership.js';

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run platform:grant-admin -- existing-user@example.com');
  process.exitCode = 1;
} else {
  try {
    if (process.env.ALLOW_PLATFORM_ADMIN_BOOTSTRAP !== 'true') {
      throw new Error('Platform administrator bootstrap is disabled. Set ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true for an intentional one-time bootstrap.');
    }
    const tenantSchema = await pool.query("select to_regclass('public.schools') is not null as present");
    if (!tenantSchema.rows[0].present) {
      throw new Error('Platform administrator bootstrap requires the multi-tenant schools schema.');
    }

    const account = await transaction(async (client) => {
      const existing = (await client.query(
        `select id, email, status
           from users
          where lower(email) = $1
          limit 1
          for update`,
        [email]
      )).rows[0];

      if (!existing) throw new Error('The global user account does not exist. Create the global account first.');
      if (existing.status !== 'active') throw new Error('The global user account is disabled.');
      await assertNoSchoolMembership(client, existing.id);

      await client.query(
        `insert into platform_admins (user_id, status)
         values ($1, 'active')
         on conflict (user_id) do update set status = 'active'`,
        [existing.id]
      );

      await client.query(
        `insert into platform_audit_logs (actor_user_id, action, entity_type, entity_id, details)
         values ($1, 'platform_admin.bootstrap_granted', 'user', $1, $2::jsonb)`,
        [existing.id, JSON.stringify({ email: existing.email })]
      );
      return existing;
    });

    console.log(`Platform administrator access granted to ${account.email}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
