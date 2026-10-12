import pg from 'pg';
import { config } from './config.js';


// Return DATE columns as plain 'YYYY-MM-DD' strings instead of JS Date objects.
pg.types.setTypeParser(1082, (value) => value);


export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (error) => {
  console.error('Unexpected database error:', error.message);
});


/**
 * Run a query and return the full result.
 */
export function query(text, params) {
  return pool.query(text, params);
}


/**
 * Run a query and return only the first row (or undefined).
 */
export async function queryOne(text, params) {
  const result = await pool.query(text, params);

  return result.rows[0];
}


/**
 * Run several queries as one all-or-nothing transaction.
 * The callback receives a client to run its queries on.
 */
export async function transaction(callback) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');

    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
