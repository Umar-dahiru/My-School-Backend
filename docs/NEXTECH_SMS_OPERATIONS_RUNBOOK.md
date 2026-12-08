# Nextech SMS — Operations and Release Runbook

**Status:** Draft operational procedure; production rollout is blocked until the multi-tenant migration and isolation gates pass.  
**Audience:** Platform engineering and authorized operators.

## 1. Operating principles

- Never infer the target database or hosting environment.
- Never run a migration, seed, reset, or deployment without explicit authorization for the exact target.
- Never use a production database for migration experiments.
- Preserve recoverable backups before any schema or data change.
- Do not expose database URLs, JWT secrets, provider tokens, or personal data in logs or support tickets.
- Treat staging and production as separate systems with separate credentials.

## 2. Environment inventory

The project owner has identified these separate database environments:

| Environment | Intended purpose | Operational restriction |
|---|---|---|
| Neon Sava1 | Legacy testing/staging | Keep separate; do not use for Nextech production |
| Neon Sava2 | Ibnu Abbas real-school production data | Preserve; do not connect, migrate, or rotate credentials without separate explicit authorization |
| Nextech SMS Cloudflare Neon DB | Nextech SMS production database | Primary database for the Cloudflare-hosted Nextech backend; schema rollout remains gated by disposable validation and an approved migration plan |

The Nextech API is intended to run on Cloudflare Workers, with Neon PostgreSQL reached through Cloudflare Hyperdrive. Render is not part of the Nextech backend hosting architecture.

The exact connection strings and hosting URLs belong in the approved secret manager/environment configuration, not in this document or Git.

## 3. Required environment configuration

The backend currently depends on environment-driven configuration. Confirm actual names and validation in `src/config.js` before provisioning.

Typical categories:
- PostgreSQL connection string and SSL configuration.
- JWT signing secret and token expiry.
- Server port and production mode.
- CORS allowed origins.
- Public API base URL.
- Email provider credentials and sender settings.
- SMS provider token and sender ID.
- Demo reset flag (must remain disabled in production).
- Dedicated billing expiry job flag; keep RUN_FEATURE_EXPIRY_JOB=false in normal API deployments.

Never commit `.env` files or real credentials. Use separate secrets for local, staging, and production.

## 4. Safe local development

1. Confirm the repository and branch before editing.
2. Install dependencies using the repository lockfile and package manager.
3. Review the current implementation document and outstanding blockers.
4. Run unit tests that do not require a database.
5. Do not start the API if startup would connect to an unapproved database.
6. Do not run `npm run migrate`, `npm run seed`, `npm run db:setup`, or `npm run db:init` unless explicitly authorized for a disposable local database.
7. Review diffs and SQL placeholders before committing.
8. Keep the Cloudflare adapter and deployment preparation on the authorized `testing` branch. Do not merge into `main` or switch production traffic without a separate release decision.

## 5. Migration validation procedure

The staged migration is not approved for staging or production yet.

Before any execution:
1. Obtain explicit authorization naming the disposable database.
2. Restore a fresh disposable copy of the exact legacy schema and representative data.
3. Record baseline row counts, primary keys, unique constraints, foreign keys, and important academic aggregates.
4. Verify the migration's table list against `sql/schema.sql`.
5. Inspect every migration statement for restart safety and destructive behavior.
6. Run the migration only on the disposable copy.
7. Capture the full migration output and errors.
8. Compare row counts, identifiers, scores, attendance, report settings, snapshots, and attachment relationships.
9. Test school-code uniqueness and legacy-school membership backfill.
10. Test composite foreign keys, unique constraints, and RLS using the same privilege level as the application.
11. Test rollback/recovery from the pre-migration backup.
12. Update the migration validation report with database engine/version, schema revision, test date, result, and operator.

Do not proceed to staging if any table, key, row count, or constraint is unexplained.

## 6. Release gates

A multi-tenant release requires all of the following:
- All tenant-owned tables and columns are verified.
- Composite tenant foreign keys and tenant-aware uniqueness constraints are complete.
- Every route, utility, report/export, and background job is tenant-safe.
- Public branding resolves a school explicitly.
- Platform administration is separated from school administration.
- Two-tenant isolation tests pass for read, create, update, delete, export, print, and messaging.
- Tenant context does not leak across pooled connections or concurrent requests.
- Legacy data migration and recovery have been tested on a disposable copy.
- Backups and monitoring are operational.
- A staging release has been explicitly approved and verified.
- Production release has separate explicit approval.

## 7. Backup and restore procedure

This runbook defines the required process, not a command to access a database.

Before a database change:
- Identify the exact environment and owner.
- Confirm backup method, retention, encryption, and restore point.
- Create a recoverable backup using the database provider's approved mechanism.
- Verify backup completion and metadata.
- Where possible, restore into an isolated disposable environment and validate it.
- Record the backup identifier and operator in the change record.

Restore:
- Stop application writes if required by the recovery plan.
- Confirm the exact target environment and recovery point.
- Obtain explicit owner approval.
- Restore into the intended environment using the provider's approved procedure.
- Validate schema, record counts, and critical academic data before reopening traffic.
- Record the outcome and any data-loss window.

Never test restore by overwriting Sava2 or the separate Cloudflare database.

## 8. Application health and monitoring

Current health endpoint:
- `GET /api/health`

Current server startup also checks database connectivity before listening and starts the channel-job resumer after startup. This behavior requires review before multi-tenant deployment because background resumption must carry explicit tenant context.

Monitor at minimum:
- API availability and latency.
- Database pool saturation and connection errors.
- Authentication failures and rate limiting.
- Cross-tenant authorization denials.
- Email/SMS queue age, retries, and failures.
- PDF generation errors.
- Migration/schema version.
- Backup freshness and restore-test age.

Do not log passwords, bearer tokens, full guardian contact lists, or sensitive student records.

## 9. Incident response

For suspected cross-tenant data exposure:
1. Treat as a security incident.
2. Preserve relevant application and database logs.
3. Restrict the affected endpoint or tenant access if necessary.
4. Do not delete or rewrite evidence.
5. Identify the affected schools, records, time window, and access path.
6. Notify the authorized product/security owner.
7. Correct the authorization/query defect.
8. Add a regression test that reproduces the failure.
9. Verify isolation before restoring the affected functionality.
10. Record the incident, impact, remediation, and notification decisions.

For credential compromise:
- Rotate affected credentials using the approved secret-management process.
- Revoke affected sessions/tokens where supported.
- Review audit logs and access history.
- Never paste secrets into GitHub issues or chat logs.

## 10. Deployment and rollback

Deployment provider and exact production project settings must be confirmed before using this procedure.

For each release:
1. Identify commit SHA and release notes.
2. Confirm staging environment and current schema version.
3. Confirm backup and migration status.
4. Deploy to staging only after approval.
5. Run smoke tests and two-tenant isolation tests.
6. Verify reports, exports, attendance, teacher entry, and messaging.
7. Obtain production release approval.
8. Deploy using the provider's approved process.
9. Monitor error rates and tenant authorization behavior.
10. Roll back application code if the release fails; database rollback must follow a separately validated recovery plan.

Do not assume rolling back application code automatically reverses a database migration.

## 11. Current operational blockers

- The staged multi-tenant migrations have passed a representative disposable PostgreSQL 16 CI fixture; they have not been executed in the Nextech production database.
- Legacy seed/reset scripts are not safe for production multi-tenancy.
- Background channel jobs capture and re-establish tenant context; provider callback/retry and complete concurrent delivery validation remain open.
- Subscription expiry service and guarded CLI entry point are implemented and verified against disposable PostgreSQL with the restricted app role; no scheduled execution environment has been configured or run.
- The SaaS platform portal has an initial frontend implementation and syntax CI, but no browser end-to-end tests or deployment.
- Public branding/logo routes require explicit school resolution.
- Full monitoring, backup/restore validation, and incident response procedures have not been demonstrated.
- Cloudflare Worker scaffolding is being prepared on the backend `testing` branch. Production deployment remains gated on a successful Worker bundle build, required Cloudflare secrets, approved database schema rollout, and API/tenant-isolation smoke tests.


## Legacy schema setup guard — 8 December 2026

- The legacy schema setup script now checks for the schools table and refuses to run on a multi-tenant database. It also requires ALLOW_LEGACY_SINGLE_SCHOOL_MIGRATE=true for an empty legacy single-school database.
- The example environment now defaults demo reset, legacy initialization, and legacy schema setup flags to false. This prevents a copied development configuration from silently enabling destructive demo operations.
- Added unit tests for the schema setup guard. The script and SQL were not executed.


## CI verification — legacy schema setup guard — 8 December 2026

- GitHub Actions run 439 passed JavaScript syntax validation and the full test suite: 84 passed, 0 failed.
- Coverage includes the new guard that blocks the legacy schema setup script on multi-tenant databases and requires explicit opt-in for empty legacy single-school setup.
- The example environment defaults demo reset and both legacy setup flags to false.
- No database, migration, seed, or deployment operation was performed.


## Destructive script and tenant-query audit — 8 December 2026

- Closed a destructive demo-seeder gap: both `resetDemoData()` and the exported `seedDatabase(client)` now reject a database where `public.schools` exists, even when `ALLOW_DEMO_RESET=true`. The opt-in and production checks run before the reset flow proceeds; the in-transaction seed function repeats the tenant-schema check before any `TRUNCATE`.
- Static review of direct `pool.query` use found only the server's connection health check, the database diagnostic script, and the shared query helper's deliberate global-query path. No application route or background worker directly queries the pool outside tenant-aware helpers.
- Added migration-reference tests confirming that all child and parent tables named by the core and operational composite-FK migrations exist in the legacy schema or tenant foundation. This also guards against reintroducing the retired announcement-audio table.
- GitHub Actions run 504 passed syntax validation and all 96 automated tests (96 passed, 0 failed).
- No seed, reset, database query, migration, or deployment was executed against any user database. The migrations remain staged; PostgreSQL validation is still required.


## Platform identity separation hardening — 8 December 2026

- Active platform-admin identities are now rejected by school login and by per-request school-token revalidation, so previously issued school tokens for a dual-role identity no longer pass authentication.
- School-admin and teacher creation reject active platform-admin identities before creating a new membership.
- The platform-admin bootstrap CLI now requires `ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true`, verifies the multi-tenant schools schema exists, locks the global user row, and refuses accounts that still have any school membership. `.env.example` defaults the flag to false.
- Existing memberships were not automatically changed; no user records were inspected or modified in a database.
- GitHub Actions run 526 passed syntax validation and all 102 automated tests (102 passed, 0 failed).


## Platform administrator bootstrap workflow — 8 December 2026

- The guarded `npm run platform:grant-admin` command now supports either an existing global user with no school memberships, or creation of a new global-only user and platform-admin record in one transaction.
- New global accounts require a name and a minimum 12-character password supplied through `PLATFORM_ADMIN_BOOTSTRAP_PASSWORD` (not a command-line argument), plus the one-time `ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true` opt-in. The command also requires the multi-tenant `schools` schema.
- Existing accounts are locked with `FOR UPDATE`; any school membership blocks platform-admin promotion. User creation, platform role grant, and platform audit record are atomic.
- GitHub Actions run 535 passed syntax validation and all 102 automated tests (102 passed, 0 failed).
- The command has not been executed and no platform account was created.


### One-time platform administrator bootstrap

The command requires a global user with no school memberships. To create a new global-only platform administrator, set the one-time opt-in and password in the process environment (never pass the password as a CLI argument):

```bash
ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true \
PLATFORM_ADMIN_BOOTSTRAP_PASSWORD='use-a-unique-12-character-or-longer-secret' \
npm run platform:grant-admin -- platform-admin@example.com "Platform Administrator"
```

To grant an existing global-only account, omit the name and password and keep the explicit opt-in:

```bash
ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true npm run platform:grant-admin -- existing-global-user@example.com
```

The command checks the tenant schema, locks the user row, refuses any account with a school membership, and writes the platform-admin grant plus audit event in one transaction. Remove the opt-in and one-time password from the environment immediately after the authorized bootstrap. The command has not been executed as part of this implementation work.


## Scheduled subscription expiry job — implementation note

- Command: npm run billing:expire-subscriptions.
- Safety gate: the process exits without connecting to the database unless RUN_FEATURE_EXPIRY_JOB=true. Keep this flag false in normal API service configuration.
- Configure the command only in a dedicated scheduled-job environment with the approved Nextech database URL and credentials. Do not reuse Sava1, Sava2, or production credentials for tests.
- The job enumerates schools, processes each school's expired subscriptions in its own tenant transaction, and inserts expiry events atomically. It reports per-school failures and exits nonzero if any tenant fails.
- The command has not been scheduled or executed against a real database. Before enabling a schedule, validate the target environment, backup/restore posture, job logs, alerting, and retry policy, then obtain explicit release authorization.


## Subscription expiry database verification — 8 December 2026

- GitHub Actions run 644 used the disposable PostgreSQL 16 service and restricted non-owner application role to execute the real tenant-aware expiry service.
- Two past-due subscriptions across two schools were expired and two school-scoped expiry events were inserted. A future-dated subscription remained active. The service processed all three test tenants (including the legacy fixture tenant) without a tenant failure.
- This proves the service's SQL/RLS behavior in the disposable fixture, not scheduled execution, production credentials, monitoring/alerting, or provider renewal workflows.


## Messaging delivery test evidence — 8 December 2026

- GitHub Actions run 648 passed 132 automated tests. Delivery-engine tests cover partial provider failures, address-level rejection, fatal account errors, rate limiting, daily quota truncation, repeated failures, and continuation after recovery.
- Tenant-aware background-job tests verify tenant context is captured and re-established for asynchronous work and that identical announcement IDs in different schools do not collide.
- These are deterministic service/unit tests, not live Brevo/Gmail/TextFlow sandbox tests. Provider callback reconciliation, idempotency around a provider success followed by a database persistence failure, and monitoring/alerts remain open.


## Identity and membership RLS controls — 8 December 2026

- Global users and school memberships now have forced RLS under migration 20261213_nextech_identity_rls.sql. Do not grant BYPASSRLS to the normal API database role.
- The app sets transaction-local app.tenant_id for school requests, app.identity_lookup only for school administrator/teacher membership creation, and app.platform_auth for platform-admin requests. Never persist these settings at session scope.
- The one-time platform-admin bootstrap command now runs under explicit platform context. Keep ALLOW_PLATFORM_ADMIN_BOOTSTRAP=false except during a deliberate, audited bootstrap.
- GitHub Actions run 665 validated school login, platform login, membership-scoped tokens, platform-only route restrictions, and membership revocation through the actual Express app using a disposable PostgreSQL database and restricted non-BYPASSRLS role.
- The identity RLS migration remains staged. Before production rollout, inspect actual DB grants/owners and rehearse the complete migration and rollback plan on a disposable copy of representative school data.


## Latest academic workflow integration result — 8 December 2026

GitHub Actions run 681 passed 139 tests and the disposable PostgreSQL 16 integration suite. The actual Express app verified two-school authentication, school-scoped class listing and creation, student admission with a school-specific prefix, platform-only route separation, and membership revocation. This remains test-only infrastructure and does not authorize production migration or deployment.
