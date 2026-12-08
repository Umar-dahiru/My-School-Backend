import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import pg from 'pg';
import process from 'node:process';

if (!env.HYPERDRIVE?.connectionString) {
  throw new Error('The HYPERDRIVE binding is missing. Configure the Nextech Hyperdrive binding before deploying.');
}
if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be configured as a Cloudflare Worker secret with at least 32 characters.');
}

// Populate the existing environment-based configuration before loading the
// Express application. Secrets remain Cloudflare secret bindings, not vars.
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

const [{ default: app }, { runWithDatabaseClient }] = await Promise.all([
  import('./app.js'),
  import('./db.js'),
]);

// Cloudflare's Node HTTP bridge adapts Express's existing listener to the
// Workers Fetch API. Background resumers are intentionally not started here;
// scheduled delivery needs a separate, tenant-safe job design.
app.listen(3000);
const handleHttpRequest = httpServerHandler({ port: 3000 });

export default {
  async fetch(request, _workerEnv, ctx) {
    const client = new pg.Client({
      connectionString: env.HYPERDRIVE.connectionString,
    });

    try {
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
      await client.end().catch((error) => {
        console.error('Database client cleanup failed:', error.message);
      });
    }
  },
};
