import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { pool } from '../db.js';


const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const schemaPath = path.join(root, 'sql/schema.sql');
const migrationsPath = path.join(root, 'sql/migrations');


try {
  // The legacy schema.sql contains historical ALTER/DROP statements. Run it
  // only for a genuinely empty database; never replay it over a live school DB.
  const existing = await pool.query(`
    select to_regclass('public.users') as users,
           to_regclass('public.settings') as settings,
           to_regclass('public.students') as students,
           to_regclass('public.classes') as classes,
           to_regclass('public.subjects') as subjects,
           to_regclass('public.assessments') as assessments,
           to_regclass('public.assessment_drafts') as assessment_drafts,
           to_regclass('public.assessment_sheets') as assessment_sheets
  `);
  const coreTables = Object.values(existing.rows[0]);
  const hasCoreSchema = coreTables.some(Boolean);
  const hasCompleteCoreSchema = coreTables.every(Boolean);

  if (!hasCoreSchema) {
    await pool.query(readFileSync(schemaPath, 'utf8'));
    console.log('Base database schema created.');
  } else if (!hasCompleteCoreSchema) {
    throw new Error('A partial core schema was detected. No schema changes were made; inspect the database before migrating.');
  } else {
    console.log('Existing database detected. Skipped legacy schema.sql to protect existing records.');
  }

  const client = await pool.connect();

  try {
    await client.query(`
      create table if not exists schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `);

    const files = readdirSync(migrationsPath)
      .filter((name) => /^\d+_[a-z0-9_]+\.sql$/i.test(name))
      .sort();

    for (const name of files) {
      const { rows } = await client.query(
        'select 1 from schema_migrations where name = $1',
        [name]
      );

      if (rows.length) {
        console.log(`Skipping already applied migration: ${name}`);
        continue;
      }

      await client.query('begin');
      try {
        await client.query(readFileSync(path.join(migrationsPath, name), 'utf8'));
        await client.query('insert into schema_migrations (name) values ($1)', [name]);
        await client.query('commit');
        console.log(`Applied migration: ${name}`);
      } catch (error) {
        await client.query('rollback');
        throw new Error(`Migration ${name} failed: ${error.message}`);
      }
    }
  } finally {
    client.release();
  }
} catch (error) {
  console.error('Migration failed:', error.message);
  console.error('No seed command was run.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
