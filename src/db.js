import pg from 'pg';
import { config } from './config.js';


// Return DATE columns as plain 'YYYY-MM-DD' strings instead of JS Date objects.
pg.types.setTypeParser(1082, (value) => value);


export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,

  // Hosted databases close connections that sit idle. Let go of ours sooner
  // than they do, and keep the live ones awake.
  idleTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  connectionTimeoutMillis: 15000,
});

pool.on('error', (error) => {
  console.error('Unexpected database error:', error.message);
});


// Problems that mean "the connection died", not "the query is wrong".
const CONNECTION_PROBLEM = /Connection terminated|connection timeout|ECONNRESET|ETIMEDOUT|terminating connection/i;


/**
 * Run a query. If the connection had died, try once more on a fresh one.
 */
async function withRetry(run) {
  try {
    return await run();
  } catch (error) {
    if (!CONNECTION_PROBLEM.test(error.message || '')) {
      throw error;
    }

    return run();
  }
}


/**
 * Run a query and return the full result.
 */
export function query(text, params) {
  return withRetry(() => pool.query(text, params));
}


/**
 * Run a query and return only the first row (or undefined).
 */
export async function queryOne(text, params) {
  const result = await query(text, params);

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
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
