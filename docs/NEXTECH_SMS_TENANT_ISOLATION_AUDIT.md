# Nextech SMS — Tenant Isolation Audit

> **Historical baseline:** This document records an earlier partial source review and is not the current audit status. Some listed findings (including attendance tenant predicates and refresh-session controls) have since been corrected or superseded. Use `SECURITY.md` on `dev` for the current Phase 6 status and evidence. Do not treat the old branch label or checklist below as current deployment state.

**Status:** Partial static source review plus disposable PostgreSQL integration validation  
**Branch:** `main`  
**Audit type:** Repository inspection only; no database connection, migration execution, integration test, or deployment.

This audit records the current known implementation state. "Scoped" means explicit tenant-aware code has been added in the reviewed files; it does not mean cross-tenant isolation has been proven.

## 1. Area-by-area status

| Area | Current source status | Remaining work |
|---|---|---|
| School code utility | Implemented | Verify database uniqueness and collision retry in onboarding API |
| School login | Membership-bound school code + email + password | Test inactive school/membership and multi-school same-email scenarios |
| Platform login | Separate `platform_admins` lookup/token kind | Build dedicated platform APIs/dashboard and test authorization |
| Authentication middleware | Revalidates user, membership, school | Add revocation strategy and integration tests |
| Request tenant context | AsyncLocalStorage + transaction-local `app.tenant_id` | Audit direct pool/client use and concurrent request behavior |
| School administrator management | Membership-scoped route operations | Route tests and migration compatibility |
| Teacher management | Membership-scoped with school-specific profile | Migration and integration tests; global identity lifecycle remains separate |
| Student routes | Explicit school scoping added | Review every import/update/delete placeholder and relationship; integration tests |
| Class routes | Explicit school scoping and active class-teacher membership validation | Validate all joins, unique constraints, and route tests |
| Subject routes | Explicit school scoping | Convert/verify school-aware uniqueness for subject code/name |
| Assignment routes | Explicit school predicates and class/subject tenant-consistent joins | Revalidate teacher membership and composite foreign keys |
| Settings/admission/grading | Tenant-scoped reads/writes and tenant-aware keys planned | Verify singleton keys, indexes, defaults, and migration compatibility |
| Report settings/utilities | Configuration queries scoped | Report generation still requires full academic relationship audit |
| Reports and PDF/ZIP exports | Several settings and development records scoped | Verify every student/class/score join and export path |
| Assessments/results/exams | Not fully audited | Audit every read/write/submit/review/correction and tenant-consistent relationship |
| Daily attendance | Reviewed route uses school-scoped class/assignment checks, student/attendance joins, attendance-edit requests, and writes | Add cross-tenant route tests and verify behaviour with composite FKs/RLS on PostgreSQL |
| Term attendance | Reviewed sheet, record, student-history, and class lookups include school_id predicates | Add cross-tenant route tests and validate composite sheet/student FKs on PostgreSQL |
| Promotions/class history | Reviewed source/destination class, student, assessment, attendance, and history queries are school-scoped | Add cross-tenant tests and validate class-history composite FKs on PostgreSQL |
| Dashboard/overview/school reports | Not fully audited | Scope all aggregates and exported results |
| Public branding/logo | Requires a valid school code; resolves the active school globally, then reads settings inside that school's RLS tenant context | Add host/domain resolution if domain-based login is enabled; verify cache invalidation and logo asset handling |
| Announcements/messaging/SMS | Static review of `queues.js`, `recipients.js`, `deliveryStores.js`, and `channelJobs.js` confirms school context and explicit `school_id` predicates in reviewed delivery queries; separate email/SMS subscription gates added | Complete route/attachment/provider-callback audit and run concurrent two-school delivery integration tests |
| Email/SMS background jobs | Scheduler now captures the originating school ID and re-establishes tenant context inside the asynchronous callback; the periodic resumer enumerates active schools and processes each school in its own context | Audit all worker/store/provider callback queries and prove concurrent two-school isolation with integration tests |
| Activity/audit logs | Tenant-aware write helper added | Audit list/filter/export routes and ensure log records cannot cross tenants |
| Demo reset/seed | HTTP reset route permanently disabled; CLI seeder refuses production and requires explicit opt-in | Replace legacy seed fixtures with tenant-aware disposable fixtures before any multi-tenant test reset |
| Feature billing | Catalogue, immutable order snapshots, payment submission, platform review, subscription activation/expiry APIs and staged migrations implemented | Seed catalogue intentionally; verify PostgreSQL/RLS workflow, payment evidence storage, provider verification, scheduled expiry and renewal |
| Document designer/AI comments | Template CRUD/versioning/publication, approved binding resolver, safe HTML renderer, sample and report-card preview APIs implemented | Tenant asset storage, frontend preview, PDF generation, generated-document history and AI comment workflow remain open |

## 2. Confirmed high-risk code paths

### Teacher account default password

`src/config.js` currently defaults `DEFAULT_TEACHER_PASSWORD` to `teacher123`. This is predictable and must not be used in production. Replace the fallback with one-time invitation or secure random credentials and forced password setup before production onboarding.

### Public branding — tenant context corrected

`src/routes/branding.js` requires a valid school code, resolves an active school from the global `schools` table, and now establishes that school's tenant context before reading the RLS-protected `settings` row. There is no single-school or first-school fallback. Host/domain-based resolution remains a separate product decision and is not implemented by this endpoint.

### Background email/SMS delivery

`src/services/channelJobs.js` now captures `currentTenantId()` when a delivery job is scheduled, includes the school ID in the in-memory running-job key, and re-establishes that tenant context inside the asynchronous callback with `runWithTenantContext()`. The periodic resumer enumerates active schools and starts each school's pending work inside that school's context. This closes the implicit-context gap for the current in-process scheduler, but worker/store queries, provider callbacks, retries, and concurrent two-school behavior still require a complete audit and integration tests.

### Attendance helpers

The current attendance route contains lookups by class ID, teacher ID, and attendance request fields that do not visibly include `school_id` in every query. These must be converted to tenant-scoped predicates and validated against same-school assignments before attendance is considered safe.

### Demo reset

`src/routes/admin.js` exposes a demo-reset handler guarded by configuration. The underlying seed/reset script contains destructive operations. It must remain disabled in production and must not be reused for tenant onboarding or normal data maintenance.

## 3. Required query-review checklist

For every SQL statement in a tenant-owned workflow, verify:

- [ ] SELECT includes `school_id = authenticatedSchoolId` or joins through a tenant-owned parent with matching school ID.
- [ ] JOIN predicates include tenant equality where both sides are school-owned.
- [ ] INSERT includes the authenticated `school_id`.
- [ ] UPDATE includes tenant scope in the WHERE clause.
- [ ] DELETE includes tenant scope in the WHERE clause.
- [ ] Subqueries and aggregates include tenant scope.
- [ ] Exports, PDFs, ZIPs, and downloads enforce the same tenant checks.
- [ ] IDs supplied by the client are validated as belonging to the same school.
- [ ] Background jobs carry and validate tenant ID.
- [ ] Any global identity lookup is intentionally global and does not expose school-owned profile data.
- [ ] Transaction callbacks use the supplied client rather than a new pool connection.
- [ ] RLS behavior is tested using the actual application DB role.

## 4. Minimum cross-tenant test matrix

Create two schools (A and B) with:
- Different school admins.
- One global user who has memberships in both schools.
- Distinct teachers, classes, subjects, and students.
- At least one same-email identity scenario across school memberships.
- Distinct settings, reports, attendance, and announcements.

For every endpoint family, prove:
1. School A cannot list School B records.
2. School A cannot fetch a School B record by guessed ID.
3. School A cannot update/delete a School B record by guessed ID.
4. School A cannot create a relationship to a School B class/student/subject.
5. School A cannot download a School B report, attachment, logo, or export.
6. A user switching from School A to School B receives the correct membership role and tenant context.
7. A queued email/SMS job for School A cannot read or send School B content.
8. Concurrent requests cannot leak tenant context through pooled connections.

## 5. Audit limitations

This is a partial static audit, not a complete proof. It does not inspect every SQL statement in every source file and does not validate database constraints. The audit must be updated after each route/service conversion and completed with automated two-tenant tests against a disposable migrated database.

## Messaging service static review — 7 December 2026

- Reviewed the announcement queue, recipient lookup, delivery-store, and background-job service SQL. Tenant-owned delivery reads/writes use the current school context and explicit school predicates; the global active-school enumeration in the resumer is intentionally platform-wide and each school is then processed in its own tenant context.
- Email and SMS delivery actions now have separate optional entitlements. In-app announcement reads remain core.
- Static source review does not establish database-level isolation. Composite constraints, attachment download paths, provider callbacks, and concurrent two-school delivery tests remain open.

## Direct pool and operational script audit — 8 December 2026

- Repository search found direct pool usage in startup health checking, the tenant-aware database wrapper, and operational scripts. No school request route was found importing and querying the pool directly in the audited search.
- Startup health check and schema inspection/migration scripts are intentionally global operational paths. Platform-admin bootstrap is also global by design; it now runs the user lookup, platform-admin grant, and platform audit insert in one transaction so a failed audit write rolls back the privilege grant.
- The legacy single-school initializer now checks for the multi-tenant schools table and refuses to run when that schema is present. On a legacy empty single-school database it additionally requires explicit ALLOW_LEGACY_SINGLE_SCHOOL_INIT=true.
- The destructive demo seeder now refuses production execution and requires ALLOW_DEMO_RESET=true before truncating or reseeding. The HTTP demo-reset route remains permanently disabled. The explicit flag is for disposable development databases only and is not a production-safe tenant reset mechanism.
- Added pure unit tests for the destructive-script guards. This remains a static repository audit; no database connection or script execution was performed.
- Remaining: inspect all route/service transaction callbacks for nested queries that bypass the provided client, audit tenant context in every background callback, and prove isolation with PostgreSQL tests using the actual application role.


## CI verification — direct pool and destructive script safeguards — 8 December 2026

- GitHub Actions run 407 passed JavaScript syntax validation and the full Node test suite: 73 passed, 0 failed.
- New tests cover production denial for demo seeding, required explicit reset opt-in, multi-tenant schema rejection by the legacy initializer, and explicit legacy initializer opt-in.
- Platform-admin bootstrap now uses one transaction for user lookup, privilege grant, and audit event.
- This CI run does not execute the operational scripts or connect to PostgreSQL. No database, migration, seed, or deployment operation was performed.


## Transaction callback client audit — 8 December 2026

- Static review of transaction callbacks found one helper in the results workflow that used the global tenant-aware query helper while an outer transaction was open. Its class/subject description lookups now accept and use the supplied transaction client when called inside draft-save, submit, and correction transactions.
- The standalone results-review description path continues to use the ordinary tenant-aware query helper because it is outside a transaction.
- Added a focused test proving both description lookups use the supplied client and current tenant ID.
- This is a targeted audit finding, not a certification that every transaction callback has been exhaustively verified. Continue reviewing helper calls and background services; PostgreSQL transaction/RLS integration remains outstanding.


## CI verification — transaction client consistency — 8 December 2026

- GitHub Actions run 414 passed JavaScript syntax validation and the full test suite: 74 passed, 0 failed.
- The new test verifies result sheet description queries use the supplied transaction client and current tenant ID when called inside a transaction.
- This is a focused helper test, not a full audit of every transaction callback or a PostgreSQL/RLS integration test.
- No database connection, migration, seed, or deployment was performed.


## Tenant-aware business-key uniqueness review — 8 December 2026

- Static comparison of the legacy schema with the tenant foundation found 13 school-owned business keys that remain globally unique. This would prevent different schools from reusing class names, subject names/codes, admission numbers, or matching academic workflow keys.
- Added a separate staged migration that replaces only exact legacy unique constraints with school-scoped composite unique constraints. It validates table and school_id presence, preserves unrelated unique constraints, and refuses to proceed if the tenant foundation is missing.
- The global users email uniqueness remains intentional because users are global identities with multiple school memberships.
- Added static migration-coverage tests. The migration is not wired into the runner and has not been executed. PostgreSQL constraint discovery, duplicate handling, migration rollback, and actual RLS behaviour remain unverified.
- Composite tenant foreign keys remain a separate critical task; tenant-aware unique constraints alone do not prevent cross-school relationships.


## Core academic composite foreign keys — 8 December 2026

- Added a staged migration to enforce same-school relationships for classes, subjects, students, class-subject links, teacher assignments, and assessments.
- The migration creates required unique parent keys on (school_id, id) for classes, subjects, and students, then adds 12 composite foreign keys. Teacher identities are checked against same-school memberships.
- Existing single-column foreign keys remain in place to preserve legacy delete semantics. Composite constraints are deferrable so nullable legacy relationships that use SET NULL can complete their existing delete action before commit-time validation.
- Added static migration-coverage tests. The migration is staged only; no SQL was executed. Existing data validation, PostgreSQL trigger behaviour, delete semantics, and two-school relationship tests remain mandatory before rollout.
- This covers core academic relationships only. Attendance, exams, report records, announcements, term attendance, billing, and document designer relations remain to be audited and constrained.


## Operational composite tenant relationships — 8 December 2026

- Added a staged migration for tenant-consistent relationships across student class history, announcements and delivery records, attendance, exam papers/questions, assessment sheets/drafts/corrections, attendance edit requests, report assessments/comments/signatures, and term attendance.
- Added four composite parent keys and 33 composite relationship definitions. Audit actor columns remain global-user references so historical attribution does not prevent removal of a school membership.
- The core academic migration now links school teacher profiles and current teacher assignments to same-school memberships. The teacher-removal route clears class-teacher assignments and deletes the school employment profile before removing that membership; historical assessment teacher IDs remain global identity references.
- Static migration-coverage tests were added. No migration was executed. PostgreSQL validation of trigger ordering, cascades, SET NULL compatibility, existing rows, and cross-school insert rejection is still required.


## CI verification — operational composite tenant relationships — 8 December 2026

- GitHub Actions run 431 passed JavaScript syntax validation and the complete test suite: 82 passed, 0 failed.
- Static tests cover the core and operational composite-FK migration definitions and tenant relationship lists. They do not execute SQL or validate PostgreSQL constraint semantics.
- Teacher removal now clears current class-teacher links and removes the school-specific teacher profile before deleting the school membership. This preserves the intended global user identity and other-school memberships.
- All tenant-integrity migrations remain staged and unexecuted. No database connection, migration, seed, or deployment was performed.


## Legacy schema setup guard — 8 December 2026

- The legacy schema setup script now checks for the schools table and refuses to run on a multi-tenant database. It also requires ALLOW_LEGACY_SINGLE_SCHOOL_MIGRATE=true for an empty legacy single-school database.
- The example environment now defaults demo reset, legacy initialization, and legacy schema setup flags to false. This prevents a copied development configuration from silently enabling destructive demo operations.
- Added unit tests for the schema setup guard. The script and SQL were not executed.


## CI verification — legacy schema setup guard — 8 December 2026

- GitHub Actions run 439 passed JavaScript syntax validation and the full test suite: 84 passed, 0 failed.
- Coverage includes the new guard that blocks the legacy schema setup script on multi-tenant databases and requires explicit opt-in for empty legacy single-school setup.
- The example environment defaults demo reset and both legacy setup flags to false.
- No database, migration, seed, or deployment operation was performed.


## Public branding tenant-context correction — 8 December 2026

- Confirmed that public branding already required an explicit school code, but its settings join ran without a tenant context and could be blocked by forced RLS.
- Updated branding lookup to resolve the active school first, then read the settings row inside runWithTenantContext(schoolId). Unknown/inactive schools fail before entering tenant context.
- Added tests for context propagation, unknown-school rejection, and missing settings. CI verification is pending.


## CI verification — public branding tenant context — 8 December 2026

- GitHub Actions run 448 passed JavaScript syntax validation and the full test suite: 87 passed, 0 failed.
- New tests verify public branding resolves the school globally, then reads settings only inside the resolved school's tenant context; unknown/inactive schools and missing settings fail closed.
- This is mocked context coverage, not a live PostgreSQL/RLS integration test.
- No database, migration, seed, or deployment operation was performed.


## Tenant-aware upsert compatibility — 8 December 2026

- Updated runtime ON CONFLICT targets for assessment sheets, official assessments, daily attendance, announcement email/SMS deliveries, and term attendance to include school_id.
- These targets now match the composite unique constraints staged in the tenant business-key migration. Global user identity and unrelated conflict handling remain unchanged.
- Added static tests covering all seven updated conflict targets. No SQL was executed; the staged migration and upsert behaviour still require disposable PostgreSQL validation.


## CI verification — tenant-aware upsert targets — 8 December 2026

- GitHub Actions run 463 passed JavaScript syntax validation and the full test suite: 89 passed, 0 failed.
- Static tests verify the seven runtime ON CONFLICT targets now include school_id and align with the staged tenant-scoped business-key constraints.
- These tests do not run the migrations or prove PostgreSQL conflict inference. No database, migration, seed, or deployment operation was performed.


## Attendance and promotion query review — 8 December 2026

- Reviewed daily attendance, term attendance, and promotion route SQL. The inspected class, teacher-assignment, student, attendance, edit-request, term-sheet, record, assessment, and class-history queries include explicit school_id scoping.
- Updated the area status table to distinguish reviewed source scoping from still-pending PostgreSQL/RLS and cross-school integration proof.
- The operational composite-FK migration now covers the corresponding attendance, term-attendance, history, and report relationships. It remains staged and unexecuted.


- Reviewed SQL column order and parameter arrays for all seven updated upserts. Each insert supplies school_id in the first parameter position, and each conflict target matches the corresponding staged composite unique key.


## Tenant key and association audit correction — 8 December 2026

- Tracing the original tenant foundation migration showed that it already converts the `settings`, `report_header`, report-period/fee/signature, grading, admission, education-section, and report annotation primary keys to school-scoped keys. The supplemental migration was therefore narrowed to avoid duplicating or conflicting with that existing work.
- Added staged migration `sql/migrations/20261212_nextech_tenant_association_keys.sql` to convert the remaining compound primary keys on `class_subjects`, `announcement_reads`, `assessment_drafts`, and `term_attendance_records` to include `school_id`.
- Removed an obsolete `announcement_audio` relationship from the operational composite-FK migration because the current schema explicitly retires that table.
- Fixed the manual-number SMS queue upsert to use `ON CONFLICT (school_id, announcement_id, phone)`; both SMS queue paths are now covered by a static test.
- GitHub Actions run 478 passed syntax validation and all 91 automated tests (91 passed, 0 failed). Later changes to the operational migration and supplemental association migration are awaiting their own CI verification.
- All SQL migrations remain staged and unexecuted. PostgreSQL constraint dependencies, existing-row compatibility, and two-school write/read isolation still require disposable-database validation.


## CI verification — tenant association key and migration-reference audit — 8 December 2026

- GitHub Actions run 494 passed JavaScript syntax validation and the complete automated test suite: 93 passed, 0 failed.
- Static coverage now checks the tenant foundation's school-scoped singleton/report keys, the supplemental association-table primary keys, the manual SMS queue's two tenant-aware upserts, and the operational migration's retired-table exclusion.
- The supplemental association migration is ordered after the operational composite foreign-key migration and only changes association-table primary keys. The tenant foundation already handles the configuration and report keys.
- This remains static/source validation. No PostgreSQL database was connected, no SQL migration was executed, and no deployment was performed.


## Destructive script and tenant-query audit — 8 December 2026

- Closed a destructive demo-seeder gap: both `resetDemoData()` and the exported `seedDatabase(client)` now reject a database where `public.schools` exists, even when `ALLOW_DEMO_RESET=true`. The opt-in and production checks run before the reset flow proceeds; the in-transaction seed function repeats the tenant-schema check before any `TRUNCATE`.
- Static review of direct `pool.query` use found only the server's connection health check, the database diagnostic script, and the shared query helper's deliberate global-query path. No application route or background worker directly queries the pool outside tenant-aware helpers.
- Added migration-reference tests confirming that all child and parent tables named by the core and operational composite-FK migrations exist in the legacy schema or tenant foundation. This also guards against reintroducing the retired announcement-audio table.
- GitHub Actions run 504 passed syntax validation and all 96 automated tests (96 passed, 0 failed).
- No seed, reset, database query, migration, or deployment was executed against any user database. The migrations remain staged; PostgreSQL validation is still required.


## Platform identity separation — 8 December 2026

- Added a shared membership guard that prevents an active global platform administrator identity from being assigned a school-admin or teacher membership.
- Applied the guard inside the locked user-creation transaction for both school administrator and teacher creation. School provisioning already had an equivalent platform-admin check.
- Added tests for regular-user allowance, active platform-admin rejection, and guard wiring in both routes.
- GitHub Actions run 513 passed syntax validation and all 99 automated tests (99 passed, 0 failed).
- Existing memberships are not automatically removed or altered. This change only blocks new school membership assignments to active platform administrators.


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


## Composite foreign-key schema/column audit — 8 December 2026

- Strengthened the migration-reference test to parse the legacy schema and tenant foundation definitions, then verify every child and parent table and column named by the core and operational composite-FK migrations, including the injected `school_id` columns.
- This guards against nonexistent tables/columns in staged DDL, in addition to the retired-table check.
- GitHub Actions run 541 passed syntax validation and all 102 automated tests (102 passed, 0 failed).
- Static verification only; SQL remains unexecuted and PostgreSQL constraint semantics still require a disposable database.


## Background delivery tenant-isolation tests — 8 December 2026

- Added an asynchronous worker test confirming scheduled delivery work captures and re-establishes the originating school context after leaving the request/resumer scope.
- Added a concurrent two-school test confirming identical channel/announcement identifiers do not collide across tenant-scoped running-job keys and each job observes its own school context.
- Existing delivery stores and recipient queries were reviewed: they require a tenant context and include explicit `school_id` predicates on queue reads, status updates, quota counts, and recipient resolution.
- GitHub Actions run 546 passed syntax validation and all 103 automated tests (103 passed, 0 failed).
- These tests use in-process tenant context and mocked/no database access. Real PostgreSQL RLS and two-school provider delivery tests remain outstanding.


## Empty-tenant report settings defaults — 8 December 2026

- Fixed the report-settings read endpoint for a newly provisioned or admin-only tenant that has no saved `settings` or `report_header` row. It now returns a calculated academic-year/First-Term default and a safe report-header default without inserting or mutating records.
- Existing school-specific saved settings and report headers remain authoritative.
- Added tests for missing rows, September academic-year rollover, and preservation of saved values.
- GitHub Actions run 567 passed syntax validation and all 113 automated tests (113 passed, 0 failed).
- No database writes, migrations, or deployment were performed.


## Production teacher credential hardening — 8 December 2026

- Removed the shared `teacher123` fallback from production teacher creation. A newly created global teacher identity must receive an explicit password of at least eight characters; the configured fallback remains development-only.
- Existing global users can be added to another school without changing their existing global password. Password hashing now occurs only when a new global teacher identity is inserted.
- Added tests for production password enforcement, development fallback, and explicit-password handling. GitHub Actions run 578 passed 116 tests, 0 failed.
- The existing frontend labels the initial teacher password as optional; production API validation now requires it when a new identity is created. The frontend copy should be aligned in a separate frontend task.


## Tenant context concurrency and RLS setup tests — 8 December 2026

- Added tests for required tenant IDs, same-school nested context, rejection of cross-school context switches, and concurrent asynchronous contexts for two different schools.
- Added static checks that tenant-aware query/transaction helpers use transaction-local `set_config('app.tenant_id', ..., true)`, commit/rollback correctly, and always release pooled connections.
- GitHub Actions run 585 passed syntax validation and all 120 automated tests (120 passed, 0 failed).
- These tests verify AsyncLocalStorage behaviour and source wiring only; they do not replace real pooled-connection and PostgreSQL RLS integration tests.


## Disposable PostgreSQL migration and two-school RLS harness — 8 December 2026

- Added `test/postgresTenantMigration.integration.js` and `npm run test:postgres-tenant`. The harness refuses to connect unless the URL resolves to localhost/127.0.0.1 on port 5432 and the database name is exactly `nextech_test`; URLs containing Neon, Sava, production, Render, or Supabase identifiers are rejected.
- Added a separate GitHub Actions job using a fresh PostgreSQL 16 service container with CI-only credentials. It applies the legacy baseline schema, then the tenant foundation, feature billing, Document Designer, tenant business-key, core composite-FK, operational composite-FK, and association-key migrations in dependency order.
- The integration assertions inspect every expected tenant-owned table for enabled and forced RLS plus a tenant policy, verify composite tenant-FK and tenant-scoped association primary-key coverage, and exercise actual two-school read isolation and cross-school insert rejection against `school_feature_orders` using a non-owner, non-superuser, non-BYPASSRLS role.
- This job is isolated from Sava1, Sava2, Neon, Render, and production secrets. It is a CI-only disposable database; it does not wire the staged migrations into the production migration runner and does not execute migrations on any existing database.
- GitHub Actions run 620 passed both jobs: JavaScript syntax validation and all 121 unit tests (121 passed, 0 failed); the PostgreSQL 16 integration job also passed. Its logs confirm the baseline schema and all seven staged tenant migrations applied successfully on a fresh disposable database, with 43 tenant tables verified for forced RLS/policies, 44 composite tenant foreign keys, four tenant-scoped association primary keys, and real two-school read isolation plus cross-school insert rejection. A restricted application login also exercised the production `src/db.js` query helper across both tenants and confirmed the transaction-local tenant setting was cleared before the pooled connection was reused without tenant context.
- This validates fresh-schema migration compatibility and a representative live PostgreSQL RLS path only. It does not validate backfilling a populated legacy school, delete/cascade/SET NULL semantics, rollback after partial migration failure, production connection-pool sizing/role deployment, every tenant query, or all feature workflows. The staged migrations remain outside the production migration runner.



## Disposable PostgreSQL migration and RLS validation — 8 December 2026

- GitHub Actions run 625 completed successfully against an isolated PostgreSQL 16 service database named nextech_test; the test guard rejects remote/production-style database hosts and requires a localhost-only restricted application role.
- The test inserted a representative legacy single-school fixture before migrations: global admin and teacher identities, settings, class, subject, class-subject association, student, teacher assignment, assessment, attendance, announcement, and announcement delivery.
- After applying the eight staged migrations, assertions confirmed the legacy school was created from settings, the school code matched the Nextech format, the same global user IDs became school memberships with the correct roles, legacy record IDs remained present, tenant ownership was backfilled, class/subject and teacher associations survived, global users remained unscoped, school settings were preserved, and the teacher profile was backfilled.
- PostgreSQL catalog assertions verified forced RLS and tenant policies on 43 tenant tables, at least 44 composite tenant foreign keys, and four tenant-scoped association primary keys.
- A non-owner, non-BYPASSRLS role proved School A could read only its own billing row and could not insert a School B row. The real src/db.js query helper then proved School A and School B receive separate results and that SET LOCAL app.tenant_id does not leak after a pooled transaction commits.
- This is a successful migration/RLS integration fixture, not a complete tenant-isolation certification. It does not exercise every API route, every write/delete relationship, uploads/exports, production DB roles, provider callbacks, or all possible legacy datasets. No existing Neon database was accessed and no production migration was run.


## Global identity and membership RLS validation — 8 December 2026

- Migration 20261213_nextech_identity_rls.sql forces RLS on global users and school_memberships. Users can be read through a current-school membership, a tightly scoped identity-lookup context, or explicit platform context; membership rows are limited to the current school or explicit platform context.
- The database helper sets app.tenant_id, app.identity_lookup, and app.platform_auth only as transaction-local settings. School identity lookup is used only by school administrator/teacher membership creation; platform context is applied to platform authentication and platform API requests.
- No BYPASSRLS role grant was added. The integration app role remains non-owner and NOBYPASSRLS.
- GitHub Actions run 665 passed all 139 tests and the disposable PostgreSQL integration suite. Actual Express HTTP checks proved two-school login separation, distinct membership claims, platform/school role separation, school-route denial for platform tokens, and immediate token invalidation after membership disablement.
- This test is representative, not exhaustive: it does not yet cover every school user-creation route, every platform provisioning workflow, every data mutation/delete, or production database role configuration.


## Selected academic route integration — 8 December 2026

- The actual Express API was run against the disposable PostgreSQL database using a restricted non-owner, non-BYPASSRLS role.
- School A and School B class listings were isolated; a class created through School A's authenticated API was not visible to School B.
- A student created in School A received its school-specific admission prefix and was not visible in School B's student list.
- GitHub Actions run 681 passed. This adds concrete read/write evidence beyond the earlier billing-table RLS fixture; comprehensive route coverage remains incomplete.


## Latest selected academic E2E confirmation — run 681

GitHub Actions run 681 passed 139 automated tests and the disposable PostgreSQL 16 integration suite. In addition to the identity, RLS, expiry and pooled-context checks, the actual Express app created a class and student for School A, applied the configured admission prefix, and verified School B could not read those records. Full route coverage remains incomplete.


### Configurable school sections

`school_sections` is a tenant-owned table protected by forced row-level security and the request-scoped `app.tenant_id` policy. The composite foreign key from `(classes.school_id, classes.level)` to `(school_sections.school_id, school_sections.name)` prevents a class from referencing a section belonging to another school. Section APIs and tests always use the authenticated membership's school ID; client-supplied school IDs are not accepted.
