import { env } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import process from 'node:process';
import { classifyWorkerHealthRequest, databaseUnavailableResponse } from './utils/workerHealth.js';
import { runWithWorkerBindings } from './utils/cloudflareBindings.js';
export { ChatRelayProbe } from './durableObjects/ChatRelayProbe.js';

let runtimePromise;

async function initializeRuntime() {
  if (!env.HYPERDRIVE?.connectionString) {
    throw new Error('The HYPERDRIVE binding is missing. Configure the Nextech Hyperdrive binding before serving requests.');
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be configured as a Cloudflare Worker secret with at least 32 characters.');
  }

  const requiredRateLimitBindings = [
    'SCHOOL_LOGIN_SHARED_LIMITER',
    'PARENT_LOGIN_SHARED_LIMITER',
    'AUTH_RECOVERY_SHARED_LIMITER',
    'AUTH_RESET_SHARED_LIMITER',
    'AUTH_REFRESH_SHARED_LIMITER',
  ];
  const missingRateLimitBindings = requiredRateLimitBindings.filter((name) =>
    typeof env[name]?.limit !== 'function');
  if (missingRateLimitBindings.length) {
    throw new Error('Required Cloudflare Rate Limiting bindings are missing: ' + missingRateLimitBindings.join(', '));
  }

  const runtimeVariables = {
    CLOUDFLARE_WORKER: 'true',
    DATABASE_URL: env.HYPERDRIVE.connectionString,
    JWT_SECRET: env.JWT_SECRET,
    NODE_ENV: env.NODE_ENV || 'production',
    JWT_EXPIRES: env.JWT_EXPIRES || '8h',
    CORS_ORIGIN: env.CORS_ORIGIN || '',
    EMAIL_PROVIDER: env.EMAIL_PROVIDER || 'brevo',
    EMAIL_FROM: env.EMAIL_FROM || '',
    GMAIL_USER: env.GMAIL_USER || '',
    GMAIL_CLIENT_ID: env.GMAIL_CLIENT_ID || '',
    GMAIL_CLIENT_SECRET: env.GMAIL_CLIENT_SECRET || '',
    GMAIL_REFRESH_TOKEN: env.GMAIL_REFRESH_TOKEN || '',
    FRONTEND_URL: env.FRONTEND_URL || '',
    BILLING_BANK_NAME: env.BILLING_BANK_NAME || '',
    BILLING_ACCOUNT_NAME: env.BILLING_ACCOUNT_NAME || '',
    BILLING_ACCOUNT_NUMBER: env.BILLING_ACCOUNT_NUMBER || '',
    BILLING_WHATSAPP_NUMBER: env.BILLING_WHATSAPP_NUMBER || '',
    BREVO_API_KEY: env.BREVO_API_KEY || '',
    TEXTFLOW_API_TOKEN: env.TEXTFLOW_API_TOKEN || '',
    TEXTFLOW_SENDER_ID: env.TEXTFLOW_SENDER_ID || 'Nextech',
    AI_ENABLED: env.AI_ENABLED || 'false',
    GEMINI_API_KEY: env.GEMINI_API_KEY || '',
    ALLOW_DEMO_RESET: 'false',
    PUBLIC_API_URL: env.PUBLIC_API_URL || '',
  };

  for (const [key, value] of Object.entries(runtimeVariables)) {
    process.env[key] = String(value);
  }

  const [{ default: app }, { runWithDatabaseClient, runWithPlatformContext }, { default: pg }] =
    await Promise.all([
      import('./app.js'),
      import('./db.js'),
      import('pg'),
    ]);

  // Express listens on an internal Workers HTTP server port. Incoming Worker
  // requests are bridged with handleAsNodeRequest, inside request context.
  app.listen(3000);

  return { pg, runWithDatabaseClient, runWithPlatformContext };
}

function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = initializeRuntime().catch((error) => {
      runtimePromise = undefined;
      throw error;
    });
  }
  return runtimePromise;
}

export default {
  async scheduled(_controller, workerEnv) {
    let client;
    try {
      const { pg, runWithDatabaseClient, runWithPlatformContext } = await getRuntime();
      const bindings = workerEnv || env;
      if (!bindings.HYPERDRIVE?.connectionString) throw new Error('HYPERDRIVE is unavailable for chat retention cleanup.');
      client = new pg.Client({ connectionString: bindings.HYPERDRIVE.connectionString });
      await client.connect();
      const result = await client.query('select cleanup_parent_school_chat_expired() as removed_count');
      console.log(JSON.stringify({
        event: 'parent_school_chat_retention_cleanup',
        removedCount: Number(result.rows?.[0]?.removed_count || 0),
      }));
      const { runSubscriptionLifecycleReminders } = await import('./services/subscriptionLifecycleReminders.js');
      const reminders = await runWithDatabaseClient(client, () => runWithPlatformContext(() => runSubscriptionLifecycleReminders()));
      console.log(JSON.stringify({ event: 'subscription_lifecycle_reminders', ...reminders }));
      if (reminders.failures.length) throw new Error('One or more school subscription reminders failed.');
    } catch (error) {
      console.error(JSON.stringify({ event: 'scheduled_tasks_failed', errorClass: error?.name || 'Error' }));
      throw error;
    } finally {
      if (client) await client.end().catch(() => {});
    }
  },

  async fetch(request, workerEnv, _ctx) {
    const requestUrl = new URL(request.url);
    if (requestUrl.pathname === '/api/parent-school-chat/realtime'
      && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const token = requestUrl.searchParams.get('token') || '';
      const encodedPayload = token.split('.')[0];
      let schoolId = '';
      try {
        const normalized = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
        const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
        schoolId = JSON.parse(atob(padded)).schoolId || '';
      } catch {
        return new Response('Invalid chat connection token.', { status: 401 });
      }
      const relay = (workerEnv || env).PARENT_SCHOOL_CHAT_RELAY;
      if (!schoolId || !relay) return new Response('Chat relay is unavailable.', { status: 503 });
      return relay.get(relay.idFromName(String(schoolId))).fetch(request);
    }
    let client;
    const { isLivenessProbe, isDatabaseReadinessProbe } = classifyWorkerHealthRequest(request);

    try {
      const { pg, runWithDatabaseClient } = await getRuntime();

      // Liveness must remain available during a database outage. The dedicated
      // readiness endpoint below is responsible for reporting database health.
      if (isLivenessProbe) {
        return await handleAsNodeRequest(3000, request);
      }

      client = new pg.Client({
        connectionString: env.HYPERDRIVE.connectionString,
      });
      await client.connect();

      return await runWithWorkerBindings(workerEnv || env, () => runWithDatabaseClient(
        client,
        () => handleAsNodeRequest(3000, request),
      ));
    } catch (error) {
      // Correlate Worker-level failures without exposing request secrets or SQL details.
      console.error(JSON.stringify({
        event: 'worker_request_failed',
        requestId: request.headers.get('cf-ray') || null,
        method: request.method,
        path: new URL(request.url).pathname,
        errorCode: error?.code || null,
        errorClass: error?.name || 'Error',
        messageCategory: /invalid input syntax.*uuid/i.test(error?.message || '') ? 'invalid_tenant_identifier' : /permission denied/i.test(error?.message || '') ? 'database_permission_denied' : /does not exist|undefined table|undefined column/i.test(error?.message || '') ? 'database_schema_mismatch' : /connection terminated|connection timeout|econnreset|etimedout|too many clients/i.test(error?.message || '') ? 'database_connection_failure' : 'worker_request_failure',
      }));
      if (isDatabaseReadinessProbe) {
        return databaseUnavailableResponse();
      }
      return Response.json(
        { ok: false, error: 'The API could not process this request.' },
        { status: 500 },
      );
    } finally {
      if (client) {
        await client.end().catch((error) => {
          console.error('Database client cleanup failed:', error.message);
        });
      }
    }
  },
};
