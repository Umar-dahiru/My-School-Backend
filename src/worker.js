import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import process from 'node:process';

let runtimePromise;

async function initializeRuntime() {
  if (!env.HYPERDRIVE?.connectionString) {
    throw new Error('The HYPERDRIVE binding is missing. Configure the Nextech Hyperdrive binding before serving requests.');
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be configured as a Cloudflare Worker secret with at least 32 characters.');
  }

  // Populate the existing environment-based configuration before loading the
  // Express application. Do this during a request, not during module startup:
  // Cloudflare Workers prohibit dynamic imports and other async I/O at global scope.
  const runtimeVariables = {
    CLOUDFLARE_WORKER: 'true',
    DATABASE_URL: env.HYPERDRIVE.connectionString,
    JWT_SECRET: env.JWT_SECRET,
    NODE_ENV: env.NODE_ENV || 'production',
    JWT_EXPIRES: env.JWT_EXPIRES || '8h',
    CORS_ORIGIN: env.CORS_ORIGIN || '',
    EMAIL_PROVIDER: env.EMAIL_PROVIDER || 'brevo',
    EMAIL_FROM: env.EMAIL_FROM || '',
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

  const [{ default: app }, { runWithDatabaseClient }, { default: pg }] =
    await Promise.all([
      import('./app.js'),
      import('./db.js'),
      import('pg'),
    ]);

  // Start the Express-to-Workers bridge only after the first request has
  // established an I/O context. Background resumers are intentionally omitted;
  // scheduled delivery requires a separate tenant-safe job design.
  app.listen(3000);
  const handleHttpRequest = httpServerHandler({ port: 3000 });

  return { app, pg, runWithDatabaseClient, handleHttpRequest };
}

function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = initializeRuntime().catch((error) => {
      // Permit a later request to retry initialization after a transient failure.
      runtimePromise = undefined;
      throw error;
    });
  }
  return runtimePromise;
}

export default {
  async fetch(request, _workerEnv, ctx) {
    let client;

    try {
      const { pg, runWithDatabaseClient, handleHttpRequest } = await getRuntime();
      client = new pg.Client({
        connectionString: env.HYPERDRIVE.connectionString,
      });
      await client.connect();

      return await runWithDatabaseClient(
        client,
        () => handleHttpRequest(request, env, ctx),
      );
    } catch (error) {
      console.error('Nextech API request failed:', error?.message || 'Unknown error');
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
