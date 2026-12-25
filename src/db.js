import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

pg.types.setTypeParser(1082, (value) => value);

const requestDatabaseClient = new AsyncLocalStorage();
const isCloudflareWorker = process.env.CLOUDFLARE_WORKER === 'true';

const nativePool = isCloudflareWorker ? null : new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  connectionTimeoutMillis: 15000,
});

function currentDatabaseClient() {
  return requestDatabaseClient.getStore() || null;
}

/**
 * Cloudflare Workers use one short-lived pg Client per incoming request.
 * Hyperdrive owns the upstream connection pool; this ALS scope prevents a
 * Client from being shared between concurrent Worker requests.
 */
export function runWithDatabaseClient(client, callback) {
  if (!isCloudflareWorker) {
    throw new Error('Request-scoped database clients are only available in Cloudflare Workers.');
  }
  return requestDatabaseClient.run(client, callback);
}

export const pool = {
  async connect() {
    const requestClient = currentDatabaseClient();
    if (requestClient) {
      return {
        query: requestClient.query.bind(requestClient),
        release() {},
      };
    }
    if (!nativePool) {
      throw new Error('No request-scoped database client is active in this Worker invocation.');
    }
    return nativePool.connect();
  },

  query(...args) {
    const requestClient = currentDatabaseClient();
    if (requestClient) return requestClient.query(...args);
    if (!nativePool) {
      throw new Error('No request-scoped database client is active in this Worker invocation.');
    }
    return nativePool.query(...args);
  },

  on(...args) {
    return nativePool?.on(...args);
  },

  end() {
    return nativePool?.end() || Promise.resolve();
  },
};

if (nativePool) {
  nativePool.on('error', (error) => {
    console.error('Unexpected database error:', error.message);
  });
}

const tenantContext = new AsyncLocalStorage();
const CONNECTION_PROBLEM = /Connection terminated|connection timeout|ECONNRESET|ETIMEDOUT|terminating connection/i;

export function currentTenantId() {
  return tenantContext.getStore()?.schoolId || null;
}

export function currentPlatformContext() {
  return tenantContext.getStore()?.platformAuth === true;
}

export function runWithTenantIdentityLookup(schoolId, callback) {
  if (!schoolId) throw new TypeError('A school ID is required for tenant identity lookup.');
  const current = currentTenantId();
  if (current && current !== schoolId) {
    throw new Error('Attempted to switch school context inside an active request.');
  }
  return tenantContext.run({ schoolId, identityLookup: true }, callback);
}

export function runWithSchoolDomainLookupContext(callback) {
  if (currentTenantId() || currentPlatformContext()) {
    throw new Error('School-domain lookup context cannot be nested inside another authorization context.');
  }
  return tenantContext.run({ domainLookup: true }, callback);
}

export function runWithPlatformContext(callback) {
  if (currentTenantId()) throw new Error('Platform context cannot be entered from a school tenant context.');
  return tenantContext.run({ platformAuth: true }, callback);
}

export function runWithTenantContext(schoolId, callback, userId = null) {
  if (!schoolId) throw new TypeError('A school ID is required for tenant context.');
  const current = currentTenantId();
  if (current && current !== schoolId) {
    throw new Error('Attempted to switch school context inside an active request.');
  }
  return tenantContext.run({ schoolId, ...(userId ? { userId } : {}) }, callback);
}

async function withRetry(run) {
  // A Worker request owns exactly one client. Reusing a failed client would
  // make a retry unsafe; let the request fail and let the next invocation
  // establish a fresh Hyperdrive-backed connection.
  if (currentDatabaseClient()) return run();

  try {
    return await run();
  } catch (error) {
    if (!CONNECTION_PROBLEM.test(error.message || '')) throw error;
    return run();
  }
}

async function queryInContextTransaction(text, params, context) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (context.schoolId) {
      await client.query("select set_config('app.tenant_id', $1, true)", [context.schoolId]);
      if (context.userId) await client.query("select set_config('app.user_id', $1, true)", [context.userId]);
      if (context.identityLookup) {
        await client.query("select set_config('app.identity_lookup', 'true', true)");
      }
    } else if (context.platformAuth) {
      await client.query("select set_config('app.platform_auth', 'true', true)");
    } else if (context.domainLookup) {
      await client.query("select set_config('app.domain_lookup', 'true', true)");
    }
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
  const context = tenantContext.getStore();
  if (context?.schoolId || context?.platformAuth || context?.domainLookup) {
    return withRetry(() => queryInContextTransaction(text, params, context));
  }
  return withRetry(() => pool.query(text, params));
}

export async function queryOne(text, params) {
  const result = await query(text, params);
  return result.rows[0];
}

export async function transaction(callback) {
  const client = await pool.connect();
  const schoolId = currentTenantId();

  try {
    await client.query('BEGIN');
    if (schoolId) {
      await client.query("select set_config('app.tenant_id', $1, true)", [schoolId]);
      if (tenantContext.getStore()?.userId) {
        await client.query("select set_config('app.user_id', $1, true)", [tenantContext.getStore().userId]);
      }
      if (tenantContext.getStore()?.identityLookup) {
        await client.query("select set_config('app.identity_lookup', 'true', true)");
      }
    } else if (tenantContext.getStore()?.platformAuth) {
      await client.query("select set_config('app.platform_auth', 'true', true)");
    } else if (tenantContext.getStore()?.domainLookup) {
      await client.query("select set_config('app.domain_lookup', 'true', true)");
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
