import bcrypt from 'bcryptjs';
import { pool, queryOne } from '../db.js';
import { resetDemoData } from './seed.js';

// Seed only a completely empty test database. This guard prevents a service
// restart or later deployment from truncating test records.
try {
  const existing = await queryOne('select id from settings where id = 1');

  if (existing) {
    console.log('Test database already initialized; demo seed skipped.');
  } else {
    const summary = await resetDemoData();

    // Override the seed script's built-in demo admin password with a
    // test-environment secret supplied through the Render environment.
    if (process.env.TEST_ADMIN_PASSWORD) {
      const passwordHash = await bcrypt.hash(process.env.TEST_ADMIN_PASSWORD, 12);
      await pool.query(
        'update users set password_hash = $1 where email = $2',
        [passwordHash, 'admin@smartschool.test']
      );
    }

    console.log('Test database initialized with fictional demo data:', summary);
  }
} catch (error) {
  console.error('Test database initialization failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
