import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCHEMA_FILE = path.join(ROOT, 'sql', 'schema.sql');
const MIGRATIONS_DIR = path.join(ROOT, 'sql', 'migrations');

function checksum(content) {
  return createHash('sha256').update(content).digest('hex');
}

async function applyTrackedSql(name, sql) {
  const hash = checksum(sql);
  const existing = await pool.query(
    'select checksum from schema_migrations where name = $1',
    [name]
  );

  if (existing.rowCount) {
    if (existing.rows[0].checksum !== hash) {
      throw new Error(
        `Applied SQL file "${name}" has changed. Create a new migration file instead of editing an applied migration.`
      );
    }

    console.log(`Already applied: ${name}`);
    return;
  }

  const client = await pool.connect();

  try {
    await client.query('begin');
    await client.query(sql);
    await client.query(
      'insert into schema_migrations (name, checksum) values ($1, $2)',
      [name, hash]
    );
    await client.query('commit');
    console.log(`Applied: ${name}`);
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

async function migrate() {
  await pool.query(`
    create table if not exists schema_migrations (
      name text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )
  `);

  const schema = readFileSync(SCHEMA_FILE, 'utf8');
  await applyTrackedSql('schema.sql', schema);

  if (!existsSync(MIGRATIONS_DIR)) return;

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const name of files) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
    await applyTrackedSql(name, sql);
  }
}

try {
  await migrate();
  console.log('Database migration completed successfully.');
} catch (error) {
  console.error('Database migration failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
