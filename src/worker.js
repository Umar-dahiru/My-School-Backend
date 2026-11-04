/**
 * Cloudflare Workers entry point.
 *
 * The existing Node.js entry point (src/server.js) remains unchanged for Render.
 * Cloudflare supplies the Neon connection through a Hyperdrive binding. We set
 * DATABASE_URL before importing the Express app because src/config.js reads its
 * configuration during module initialization.
 *
 * Background announcement delivery is not started here. It needs a durable
 * Cloudflare Queue/Workflow integration before it can be relied on in Workers.
 */
import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import process from 'node:process';

if (!env.HYPERDRIVE?.connectionString) {
  throw new Error(
    'Missing HYPERDRIVE binding. Create a Cloudflare Hyperdrive configuration ' +
    'for the Neon TEST database and bind it as HYPERDRIVE.'
  );
}

process.env.DATABASE_URL = env.HYPERDRIVE.connectionString;
process.env.NODE_ENV = 'production';

const { default: app } = await import('./app.js');

app.listen(8787);

export default httpServerHandler({ port: 8787 });
