import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

pg.types.setTypeParser(1082, (value) => value);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  connectionTimeoutMillis: 15000,
});

pool.on('error', (error) => {
  console.error('Unexpected database error:', error.message);
});

const tenantContext = new AsyncLocalStorage();
const CONNECTION_PROBLEM = /Connection terminated|connection timeout|ECONNRESET|ETIMEDOUT|terminating connection/i;

export function currentTenantId() {
  return tenantContext.getStore()?.schoolId || null;
}

/**
 * Establishes an immutable tenant scope for the asynchronous request chain.
 * Tenant-aware query helpers use SET LOCAL inside a short transaction, so
 * pooled connections never retain a tenant ID after they are released.
 */
export function runWithTenantContext(schoolId, callback) {
  if (!schoolId) throw new TypeError('A school ID is required for tenant context.');
  const current = currentTenantId();
  if (current && current !== schoolId) {
    throw new Error('Attempted to switch school context inside an active request.');
  }
  return tenantContext.run({ schoolId }, callback);
}

async function withRetry(run) {
  try {
    return await run();
  } catch (error) {
    if (!CONNECTION_PROBLEM.test(error.message || '')) throw error;
    return run();
  }
}

async function queryInTenantTransaction(text, params, schoolId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.tenant_id', $1, true)", [schoolId]);
    const result = await client.query(text, params);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export function query(text, params) {
  const schoolId = currentTenantId();
  if (schoolId) {
    return withRetry(() => queryInTenantTransaction(text, params, schoolId));
  }
  return withRetry(() => pool.query(text, params));
}

export async function queryOne(text, params) {
  const result = await query(text, params);
  return result.rows[0];
}

/**
 * Multi-statement transaction. Tenant context is set transaction-locally.
 * Pass the callback client to every query in the transaction.
 */
export async function transaction(callback) {
  const client = await pool.connect();
  const schoolId = currentTenantId();

  try {
    await client.query('BEGIN');
    if (schoolId) {
      await client.query("select set_config('app.tenant_id', $1, true)", [schoolId]);
    }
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
