# Nextech SMS — Staging Validation Record

**Updated:** 15 December 2026  
**Backend source:** `Umar-dahiru/My-School-Backend`, branch `staging/parent-portal-validation` (branched from `main`)  
**Production status:** unchanged; no production Worker deployment or production database operation was performed.

## Isolated staging database

A new, empty Neon project was created specifically for staging. It was not branched from or populated with production data.

| Item | Value |
|---|---|
| Project | Nextech SMS Staging |
| Project ID | `sparkling-field-36995963` |
| Region | `aws-eu-central-1` (Frankfurt) |
| PostgreSQL | 17 |
| Branch | `main` |
| Branch ID | `br-purple-lab-bhawdzt0` |
| Database | `nextech_sms_staging` |
| Application role | `nextech_staging_app` |

The application role is a scoped read/write role with no superuser, role-creation, database-creation, or RLS-bypass privileges. The generated role password and database connection string are stored only in the Neon project; they must be copied directly from Neon Console into the staging host's secret environment settings. Do not commit or paste them into source control or issue comments.

## Schema applied to staging

The baseline `sql/schema.sql` was applied to the new empty database, followed by the exact 15-migration sequence used by `scripts/postgresTenantMigration.integration.js`:

- Multi-tenant foundation and identity RLS
- Feature billing and document templates
- Tenant-aware unique constraints and composite foreign keys
- Operational tenant foreign keys and association keys
- AI assistant and platform quota
- School domains and school registration applications
- Core feature catalog and three-tier billing
- Enrollment history

The three separately staged recovery migrations were also applied to staging only:

- `migrations/20261213_platform_admin_password_resets.sql`
- `migrations/20261213_school_password_resets.sql`
- `migrations/20261214_parent_accounts_and_password_resets.sql`

No legacy school, administrator, teacher, student, or parent records were copied into this staging database. No production data was used.

## Validation performed

Read-only checks executed as `nextech_staging_app` confirmed:

- The required `schools`, `school_domains`, and `report_fees` tables exist.
- Tier billing, school registration applications, school password recovery, parent accounts, parent reset tokens, parent email verification, and parent-student link tables exist.
- All 55 tenant-owned tables in the integration test's expected table list have both RLS enabled and FORCE RLS enabled.
- Parent identity, parent reset, parent verification, parent-student link, and school password reset tables have RLS enabled and FORCE RLS enabled.
- The staging application role has `rolsuper=false`, `rolbypassrls=false`, `rolcreatedb=false`, and `rolcreaterole=false`.

The backend `main` commit `e840b24c8ba96f79bde70ec8b18898cdf110fc80` has a successful Backend CI run (`49483529397`): JavaScript checks/tests, Cloudflare Worker bundle validation, and disposable PostgreSQL tenant migration integration all passed. The production Cloudflare deployment job was skipped.

## Staging host and remaining verification

A separate staging API host has **not** yet been created. The Render connector would require sending the staging database connection string and a new JWT signing secret as environment-variable values; the secure credential handoff was blocked, so no secret was passed to another service and no partially configured service was created.

To finish staging deployment:

1. Create a new Render web service from `Umar-dahiru/My-School-Backend`, branch `staging/parent-portal-validation`, region Frankfurt, build command `npm ci`, start command `node src/server.js`.
2. In Render's secret environment settings, add `DATABASE_URL` using the `nextech_staging_app` connection string from the Neon Console, `DATABASE_SSL=true`, and a newly generated random `JWT_SECRET` of at least 32 characters. Do not reuse the production JWT secret.
3. Set `NODE_ENV=production`, `AI_ENABLED=false`, `ALLOW_DEMO_RESET=false`, `EMAIL_PROVIDER=brevo`, and set `CORS_ORIGIN` and `FRONTEND_URL` to the staging frontend origin once that frontend exists. Do not add production Brevo/Textflow/Gemini credentials.
4. Verify `GET /`, `GET /api/health`, and `GET /api/health/db`, then test school login/recovery and parent registration/verification/login/recovery against staging fixtures. Email delivery requires a separately approved test email provider configuration.
5. Run two-tenant isolation tests and browser E2E before any production rollout.

## Production safety

- No Cloudflare production Worker settings, secrets, versions, or deployments were changed.
- No production Neon project, branch, database, table, or record was changed.
- No school-account email, password, or membership was changed.
- No production password-reset email was sent.
- The active Render frontend was not repointed to the staging API.
- Parent Portal migration status in production remains unchanged: not applied.
