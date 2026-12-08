import 'dotenv/config';
// Creates the two things an EMPTY database needs to be usable:
//   1. the school settings row
//   2. the first administrator login
// No students, teachers, classes or scores are created.
//
// Usage:
//   node src/scripts/init.js "Full school name" "Short name" admin@email.com "StrongPassword" "Admin Name"
import bcrypt from 'bcryptjs';
import { pool } from '../db.js';
import { assertLegacySingleSchoolInitAllowed } from '../utils/demoSafety.js';


const [schoolName, shortName, email, password, adminName = 'Administrator'] = process.argv.slice(2);

if (!schoolName || !shortName || !email || !password) {
  console.error('Usage: node src/scripts/init.js "Full school name" "Short name" admin@email.com "Password" "Admin name"');
  process.exit(1);
}

if (password.length < 8) {
  console.error('Use a password of at least 8 characters.');
  process.exit(1);
}

// Nigerian school sessions start around September.
const now = new Date();
const start = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
const session = `${start}/${start + 1}`;

try {
  const tenantSchema = await pool.query("select to_regclass('public.schools') is not null as present");
  assertLegacySingleSchoolInitAllowed({
    tenantSchemaPresent: tenantSchema.rows[0].present,
    allowLegacySingleSchoolInit: process.env.ALLOW_LEGACY_SINGLE_SCHOOL_INIT === 'true',
  });

  const existing = await pool.query('select count(*)::int as n from settings');

  if (existing.rows[0].n === 0) {
    await pool.query(
      `insert into settings (id, school_name, short_name, address, academic_year, current_term, principal, admission_prefix)
       values (1, $1, $2, '', $3, 'First Term', 'The Principal', $4)`,
      [schoolName, shortName, session, `${session}/`]
    );
    console.log(`School settings created (${session}, First Term). Change them in Settings after login.`);
  } else {
    console.log('School settings already exist - left unchanged.');
  }

  const hash = await bcrypt.hash(password, 10);

  const result = await pool.query(
    `insert into users (role, name, email, password_hash)
     values ('admin', $1, lower($2), $3)
     on conflict do nothing
     returning id`,
    [adminName, email, hash]
  );

  console.log(result.rowCount ? `Administrator created: ${email}` : `An account with ${email} already exists - left unchanged.`);
} catch (error) {
  console.error('Failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
