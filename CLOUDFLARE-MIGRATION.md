# Cloudflare Workers migration

This branch is an isolated migration target. The Render entry point and the
main branch are intentionally unchanged.

## Current status

- [x] Dedicated `cloudflare-migration` branch created from `main`.
- [x] Worker entry point added at `src/worker.js`.
- [x] Wrangler configuration added at `wrangler.jsonc`.
- [x] Confirm the lockfile resolves `pg` 8.23.1 (meets Cloudflare's 8.16.3 minimum).
- [ ] Create a Hyperdrive configuration connected to the Neon TEST database.
- [ ] Replace the placeholder Hyperdrive ID in `wrangler.jsonc`.
- [ ] Configure Worker secrets (JWT_SECRET, Brevo credentials, TextFlow token, etc.).
- [ ] Verify all imported dependencies and PDF/ZIP endpoints in the Workers runtime.
- [ ] Move announcement background delivery to Cloudflare Queues or Workflows.
- [ ] Run API integration tests against the TEST database.
- [ ] Only after approval, configure a separate production Hyperdrive binding.

## Important database safety

Use only the Neon TEST database (Sava1) for this migration. Do not configure
Sava2 or any production database while testing. Do not run seed or migration
scripts as part of a Worker deployment.

The Worker expects a Hyperdrive binding named `HYPERDRIVE`. It uses that
binding's connection string as `DATABASE_URL` before loading the existing
Express application.

## Cloudflare build settings

This is a Workers project, not a Pages static-site project.

- Root directory: repository root
- Deploy command: `npx wrangler deploy`
- Build command: leave empty (unless Cloudflare's build UI requires a command)
- Wrangler configuration: `wrangler.jsonc`

## Required secrets

Configure these under Workers & Pages > the Worker > Settings > Variables and
Secrets. Add only the credentials used by the selected integrations:

- `JWT_SECRET`
- `BREVO_API_KEY` and `EMAIL_FROM` (recommended email provider)
- `TEXTFLOW_API_TOKEN` (if SMS is enabled)
- Any other secrets used by the current backend configuration

Do not commit .env files or credentials.

## Known runtime work before production

The existing announcement sender starts background work with Node.js timers.
Workers can suspend execution after a response, so those jobs must be moved to
a durable queue/workflow and must not rely on in-memory timers or process state.

The current Gmail SMTP transport is not a suitable assumption for Workers.
Use the existing Brevo HTTP API integration and verify attachments.

PDFKit, ZIP generation, authentication, and all route dependencies require
runtime tests before this branch can be considered production-ready.
