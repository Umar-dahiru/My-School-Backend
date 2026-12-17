import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool, transaction, runWithPlatformContext } from '../db.js';
import { assertNoSchoolMembership } from '../utils/membership.js';

const [rawEmail, rawName] = process.argv.slice(2);
const email = String(rawEmail || '').trim().toLowerCase();
const name = String(rawName || '').trim();
// Use an environment variable rather than a CLI argument so the password is not written to shell history.
const password = String(process.env.PLATFORM_ADMIN_BOOTSTRAP_PASSWORD || '');
const createGlobalAccount = Boolean(name || password);
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || (createGlobalAccount && (!name || password.length < 12))) {
  console.error('Usage: npm run platform:grant-admin -- existing-user@example.com');
  console.error('   or: PLATFORM_ADMIN_BOOTSTRAP_PASSWORD="..." npm run platform:grant-admin -- new-admin@example.com "Full Name"');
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

    const passwordHash = createGlobalAccount ? await bcrypt.hash(password, 12) : null;
    const account = await runWithPlatformContext(() => transaction(async (client) => {
      let existing = (await client.query(
        `select id, email, status
           from users
          where lower(email) = $1
          limit 1
          for update`,
        [email]
      )).rows[0];

      if (existing && createGlobalAccount) {
        throw new Error('This global account already exists. Omit the name and password to grant platform access to the existing account.');
      }
      if (!existing && !createGlobalAccount) {
        throw new Error('The global user account does not exist. Supply a name and 12-character minimum password to create a global-only platform account.');
      }
      if (!existing) {
        existing = (await client.query(
          `insert into users (role, name, email, password_hash, status)
           values ('admin', $1, $2, $3, 'active')
           returning id, email, status`,
          [name, email, passwordHash]
        )).rows[0];
      }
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
        [existing.id, JSON.stringify({ email: existing.email, createdGlobalAccount: createGlobalAccount })]
      );
      return existing;
    }));

    console.log(`Platform administrator access granted to ${account.email}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
