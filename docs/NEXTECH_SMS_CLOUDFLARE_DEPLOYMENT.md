# Nextech SMS — Cloudflare Backend Deployment

**Status:** Cloudflare Worker adapter and Hyperdrive configuration prepared on the `testing` branch. Deployment remains gated on Worker secret provisioning, build verification, schema readiness, and smoke tests.

## Target production architecture

- Frontend: Vercel project `nextechsms` (`https://nextechsms.vercel.app`).
- API: Cloudflare Worker `nextech-sms-api`.
- Database: Neon project `Nextech SMS Cloudflare`, database `nextech_sms`.
- Database connectivity: Cloudflare Hyperdrive `nextech-sms-postgres`.
- Render is not part of the Nextech backend hosting architecture.

The previous Render service and the legacy `my-school-backend` Cloudflare Worker are intentionally left untouched.

## Cloudflare resources

| Resource | Name / identifier | Purpose |
|---|---|---|
| Worker | `nextech-sms-api` | Express API runtime |
| Hyperdrive | `nextech-sms-postgres` | Managed PostgreSQL connection pooling |
| Hyperdrive ID | `291a6964c8b44ff5a8b16b2adfe527a4` | Wrangler binding |
| Neon project | `small-cherry-71134171` | Dedicated Nextech database |
| Neon branch | `br-sweet-sky-bgy4yap7` | Intended production branch |
| Neon database role | `nextech_worker` | Application role for the dedicated database |

Hyperdrive caching is disabled initially. This is deliberate until tenant-context and row-level-security query behavior has been validated.

## Runtime implementation

- `src/worker.js` is the Cloudflare module entrypoint.
- Express is adapted through Cloudflare's `httpServerHandler`.
- PostgreSQL uses `pg` 8.16.3 or newer and the Hyperdrive connection string.
- Each Worker invocation creates one PostgreSQL client. The request-scoped client is held in `AsyncLocalStorage`; it is not shared across concurrent requests.
- Existing tenant-scoped query helpers retain transaction-local tenant settings.
- The Node development server continues to use its regular `pg.Pool`.
- The announcement resumer is not started in the Worker. Background delivery and subscription expiry require dedicated, tenant-safe scheduled execution before being enabled.

## Required Worker bindings

### Hyperdrive binding

Configured in `wrangler.jsonc` as `HYPERDRIVE`.

### Secret bindings

Configure these through Wrangler or the Cloudflare dashboard. Never add them to `wrangler.jsonc`, Git, issue comments, or chat.

| Binding | Required | Purpose |
|---|---:|---|
| `JWT_SECRET` | Yes | JWT signing and verification |
| `BREVO_API_KEY` | No, until email delivery is enabled | Email provider API |
| `TEXTFLOW_API_TOKEN` | No, until SMS delivery is enabled | SMS provider API |
| `GEMINI_API_KEY` | No, while AI is disabled | Gemini API |

The Worker must use a new JWT secret, not the previously exposed legacy Worker value. Changing JWT signing material invalidates old sessions.

### Non-secret variables

The current Wrangler configuration sets production mode, Brevo as the email transport, AI disabled, and demo reset disabled. The Vercel frontend origin is explicitly allow-listed.

## Deployment prerequisites

1. Review the Worker build with Wrangler dry-run and the full existing test suite.
2. Confirm the Nextech production schema and migration sequence. The database is currently uninitialized for the application; no migration has been run by this deployment work.
3. Ensure the approved schema has been validated on a disposable PostgreSQL database first.
4. Configure `JWT_SECRET` as a Cloudflare Worker secret with at least 32 random characters.
5. Rotate or replace any provider credentials that were exposed in the legacy Worker before enabling outbound messaging.
6. Confirm the frontend's API base URL points to the new Worker only after the API smoke tests pass.
7. Validate tenant isolation using two independent school tenants before production traffic is enabled.

## GitHub Actions secrets required for deployment

In the GitHub repository settings, open **Secrets and variables → Actions** and add:

| Secret name | Required | Notes |
|---|---:|---|
| `CLOUDFLARE_API_TOKEN` | Yes | Create a Cloudflare API token with Workers Scripts:Edit permission for the Nextech account. Never paste it into chat or commit it. |
| `NEXTECH_JWT_SECRET` | Yes | A new random value of at least 32 characters. Generate it with a password manager or secure random generator. Do not reuse the legacy Worker value. |
| `NEXTECH_BREVO_API_KEY` | Optional | Only after rotating the Brevo credential and enabling outbound email. |
| `NEXTECH_TEXTFLOW_API_TOKEN` | Optional | Only after rotating the TextFlow credential and enabling SMS. |
| `NEXTECH_GEMINI_API_KEY` | Optional | AI remains disabled unless explicitly configured. |

The deployment workflow is on the `testing` branch. It deploys only when a commit message contains `[deploy-cloudflare]`, or when a workflow-dispatch run is available. This marker prevents ordinary feature commits from deploying production automatically.

## Deploy commands

From the backend repository root:

```bash
npm ci
npm run cloudflare:dev
npm run cloudflare:deploy
```

Before the first production deployment, configure the required `JWT_SECRET` in the Cloudflare Worker secret store. The Worker cannot start without it.

## Database safety

- No SQL was executed against Neon during Worker setup.
- No schema migration, seed, reset, or data write was performed.
- Do not run the migration or seed scripts against the production database until the separate migration approval and validation gates are complete.
- Do not connect this Worker to Sava1, Sava2, or the old Ibnu Abbas production database.
- Do not reuse the legacy Worker database credentials.

## Rollout and rollback

Deploy the new Worker independently. Test `GET /` and `GET /api/health`, then test authentication, school branding, tenant scoping, platform administration, and school workflows. Do not point the frontend to the new API until those checks pass.

Rollback means reverting the new Worker to a known-good version. It does not mean changing or restoring any database schema automatically.
