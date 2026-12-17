import 'dotenv/config';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { pool } from '../db.js';
import { assertLegacySchemaSetupAllowed } from '../utils/demoSafety.js';


const here = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.join(here, '../../sql/schema.sql');


try {
  const tenantSchema = await pool.query("select to_regclass('public.schools') is not null as present");
  assertLegacySchemaSetupAllowed({
    tenantSchemaPresent: tenantSchema.rows[0].present,
    allowLegacySchemaSetup: process.env.ALLOW_LEGACY_SINGLE_SCHOOL_MIGRATE === 'true',
  });
  await pool.query(readFileSync(schemaPath, 'utf8'));
  console.log('Database tables are ready.');
} catch (error) {
  console.error('Migration failed:', error.message);
  console.error('Run "npm run db:check" to test your connection.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
