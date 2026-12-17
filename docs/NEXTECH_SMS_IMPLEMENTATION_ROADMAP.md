# Nextech SMS — Implementation Roadmap

**Status:** Proposed sequencing based on current repository state and documented product requirements.  
**Constraint:** Continue repository work on `main`; no database operation or deployment without separate explicit authorization.

## Phase 0 — Stabilize the existing foundation

**Goal:** Make the current intermediate branch internally consistent before extending the SaaS surface.

Tasks:
- Review the staged migration against every table/column/constraint in `sql/schema.sql`.
- Resolve any missing tables, invalid report keys, unsafe assumptions, and non-idempotent DDL.
- Review SQL parameter ordering in every changed route.
- Audit teacher creation, global identity reuse, and school-specific profile behavior.
- Replace the predictable teacher default-password onboarding with secure invitation/reset.
- Strengthen production JWT secret policy.
- Add isolated unit tests for utility functions and validation.
- Keep the migration unexecuted until disposable-database testing is authorized.

Exit criteria:
- Static schema review is complete.
- Changed route SQL is reviewed.
- Unit tests run safely in a local environment with no database connection.
- Known blockers are documented.

## Phase 1 — Complete tenant data integrity

**Goal:** Establish tenant ownership at the database and application layers.

Tasks:
- Verify all tenant-owned tables.
- Convert global unique constraints to tenant-aware unique constraints.
- Add composite tenant foreign keys for school-owned relationships.
- Verify school-specific primary keys for singleton/report configuration.
- Audit every SELECT/INSERT/UPDATE/DELETE, join, subquery, aggregate, export, and download.
- Add explicit school scope to attendance, assessment, exams, results, promotions, overview, dashboard, and school reports.
- Make public branding resolve the intended school explicitly.
- Ensure uploads, logos, report PDFs, and attachments are tenant-scoped.

Exit criteria:
- Query-level review complete.
- Composite constraints verified on a disposable database.
- Cross-tenant integration tests pass.

## Phase 2 — Tenant-aware messaging and background processing

**Goal:** Prevent asynchronous work from losing school context.

Tasks:
- Include `schoolId` in every queued email/SMS job payload.
- Validate announcement ownership before sending.
- Load school-specific settings, branding, attachments, and recipients.
- Scope delivery records, retries, SMS stats, and provider callbacks.
- Make job resumption idempotent and tenant-aware.
- Add tests for concurrent jobs across two schools.

Exit criteria:
- School A jobs cannot read or deliver School B content.
- Retry/resume and partial-failure handling preserve tenant context.

## Phase 3 — Platform administration and onboarding

**Goal:** Make the SaaS control plane usable without mixing platform and school roles.

Implemented backend foundation:
- Separate platform-admin login, token kind, request revalidation, and platform-only route guard.
- School provisioning with initial school-admin membership, school settings, generated/validated school code, and atomic platform audit event.
- Paginated school registry/search, school detail/counts, status lifecycle changes, audited school-code rotation/history.
- Feature catalogue create/update with immutable feature keys and per-term pricing.
- School-specific feature-order review, payment approval/rejection, subscription activation, and audit history.
- Platform audit-log listing.
- School membership listing and audited access status changes; safeguards prevent disabling the last active school administrator.

Implemented frontend foundation:
- Separate platform login page and session storage namespace, independent from school login sessions.
- SaaS dashboard views for overview, school registry/provisioning/lifecycle/code rotation, feature catalogue pricing, pending payment review, and platform audit trail.
- Responsive layout and frontend JavaScript syntax CI.

Remaining:
- School domain/subdomain onboarding and host-based tenant resolution.
- Secure initial-admin invitation delivery and password setup rather than entering a temporary password manually.
- Full pagination and operational filtering for large school/audit/order volumes.
- School detail view, membership administration, and audited support-access policy.
- Automated payment-provider verification, notifications, and reconciliation.
- End-to-end browser tests against a disposable environment.

Exit criteria:
- Platform and school authorization paths are separate.
- Onboarding, school lifecycle, catalogue, payment-review, and audit workflows are covered by API and browser tests.
- No default/shared credentials are used for first login.

## Phase 4 — Optional feature catalogue and billing

**Goal:** Deliver the modular SaaS pricing/activation model.

Implemented:
- Feature catalogue with stable feature keys, per-term prices, currency, and active/inactive status.
- School feature orders with server-calculated totals, immutable price/name snapshots, revision locking, payment-reference/evidence URL submission, and event history.
- SaaS Admin approval/rejection with amount verification, explicit future expiry, subscription activation, and platform audit logging.
- Entitlement middleware on selected optional modules.
- Tenant-aware subscription expiry service that processes each school in its own transaction and records expiry events.
- Guarded scheduler entry point: npm run billing:expire-subscriptions; requires RUN_FEATURE_EXPIRY_JOB=true in a dedicated job environment.

Remaining:
- Wire the expiry command to a real scheduled execution environment; no scheduler has been configured or run.
- Select and integrate a payment provider for transaction verification, webhook authentication, and reconciliation.
- Add renewal requests/extension workflow and expiry notifications.
- Complete entitlement coverage and payment workflow browser tests.
- Resolve payment evidence storage; current API accepts a validated HTTPS evidence URL, not an uploaded receipt.

Exit criteria:
- Pending/rejected requests never activate features.
- Approval cannot double-activate.
- Expiry is idempotent, runs on a schedule, and does not delete school data.
- Totals/currencies are calculated and validated server-side.
- Payment verification and renewal have tested, auditable workflows.

## Phase 5 — Document designer and report renderer

**Goal:** Allow schools to configure branded academic documents safely.

Tasks:
- Implement template JSON schema and visual editor.
- Implement approved data-binding registry.
- Implement tenant-scoped assets.
- Implement immutable published versions.
- Implement sanitized HTML/CSS rendering with Puppeteer/Chromium.
- Preserve PDFKit fallback during transition.
- Record template version on every generated document.

Exit criteria:
- Cross-tenant template/asset tests pass.
- Arbitrary JavaScript/SQL is rejected.
- Historical PDFs retain their original template version.

## Phase 6 — AI Report Card Comment Generator

**Goal:** Add AI drafting without transferring academic authority to AI.

Tasks:
- Finalize privacy/provider and school opt-in decisions.
- Implement tenant-scoped context assembly and data minimization.
- Implement draft generation, editing, regeneration, discard, and approval.
- Store prompt/model metadata and audit approval.
- Ensure official report output uses only teacher-approved text.

Exit criteria:
- AI cannot change scores or grades.
- No unapproved draft appears in an official report.
- Manual comment workflow remains available during provider outage.

## Phase 7 — Migration validation and staged rollout

**Goal:** Prove legacy data preservation and operational readiness.

Tasks:
- Obtain authorization for a named disposable database.
- Test migration against an exact restored copy of the legacy schema.
- Compare IDs, counts, grades, attendance, report snapshots, and attachment relationships.
- Test RLS with the actual application database role.
- Validate backup and restore procedures.
- Deploy only to an explicitly approved staging environment.
- Run smoke tests and full two-tenant isolation tests.
- Obtain separate production approval.

Exit criteria:
- Migration/recovery report signed off.
- Test evidence complete.
- Staging verification passed.
- Production deployment explicitly approved.

## Priority order

1. Phase 0 — stabilize the intermediate implementation.
2. Phase 1 — complete tenant integrity and application isolation.
3. Phase 2 — secure background messaging.
4. Phase 3 — complete platform onboarding/control plane.
5. Phase 4 — implement optional feature billing.
6. Phase 5 — document designer.
7. Phase 6 — AI report comments.
8. Phase 7 — migration validation and rollout.

Do not advance to rollout simply because the product features are complete. Tenant isolation and data recovery are release gates.

## Latest billing API test milestone

- Added HTTP-level Express tests for feature ordering, calculated totals, payment submission, SaaS Admin approval/rejection, and subscription activation using an injected in-memory database adapter.
- The school and platform routers now expose dependency-injected factories for isolated tests; normal application imports retain their default PostgreSQL-backed routers.
- GitHub Actions run 331 completed successfully with 29 tests passing, including the five billing lifecycle HTTP tests. Add disposable-PostgreSQL integration coverage before relying on transaction, constraint, or RLS behavior.
- Next integration work remains: complete optional-module entitlement mapping and enforcement, while preserving core report-card access and avoiding unapproved changes to existing school entitlements.


## Latest optional-module integration milestone

- Integrated the new `sms_messaging` entitlement across the dedicated SMS API and SMS announcement delivery/retry paths.
- Kept in-app announcements and email-only delivery outside the SMS entitlement gate. SMS-enabled announcement creation and the combined send endpoint enforce the subscription only when SMS is selected.
- Added canonical feature-registry and route-mapping test coverage; GitHub Actions run 331 passed. No database catalogue rows, migrations, or deployments were changed.
- Next: add API-level entitlement tests and continue with the next explicitly separable optional module after its route and product boundaries are audited.


## Communications module integration status

- SMS delivery and email delivery now have separate entitlement keys and server-side checks.
- Announcement feed functionality remains core; only external delivery actions are subscription-gated. This preserves access to historical in-app notices when a communication subscription expires.
- Feature key mapping tests have been updated but not executed. Catalogue entries remain an explicit SaaS Admin setup task; no seed rows were added.
- Next: add HTTP-level tests for entitlement denial/allowance across channel selection, send, retry, and expiry; then audit remaining optional module boundaries before adding further gates.


## CI result — billing API test milestone

- GitHub Actions run 331 passed JavaScript syntax validation across `src/` and `test/` and completed `npm test` successfully: 29 passed, 0 failed.
- The five new HTTP-level tests cover order creation and totals, payment amount validation/submission, approval and activation, rejection without activation, and required future expiry dates.
- Tests use an in-memory database adapter; disposable PostgreSQL integration, migration, RLS, and cross-tenant validation remain separate release gates.


## Latest background-processing safety milestone

- Delivery jobs now capture the originating tenant ID and explicitly re-establish that school context when asynchronous work begins. Running-job keys are school-specific, and the periodic resumer processes each active school separately.
- Added unit coverage for asynchronous tenant-context capture and isolation of running-job identity; GitHub Actions run 323 passed.
- Remaining: audit every delivery store/provider callback and validate concurrent jobs for two schools against a disposable PostgreSQL database.

## Optional-module access-control test coverage

- Added HTTP tests for the entitlement middleware's allow/deny behavior and error propagation using an injected entitlement lookup; GitHub Actions run 331 passed.
- These tests complement the billing lifecycle API tests; actual subscription lookup and route-level entitlement integration still require database-backed verification.


## CI verification — entitlement middleware

- GitHub Actions run 331 passed all 29 tests, including four HTTP tests proving inactive-feature denial, active-feature allowance, lookup-error propagation, and invalid-key rejection.
- Database-backed entitlement lookup, route-by-route subscription enforcement, and cross-tenant integration remain outstanding.


## Latest communication entitlement API tests — 7 December 2026

- Refactored the dedicated SMS and announcement routers to expose dependency-injected factories while retaining the existing production router exports.
- Added HTTP tests proving the dedicated SMS account endpoint denies an inactive entitlement and reaches the handler when active.
- Added HTTP tests proving announcement creation rejects SMS or email channel selection independently when the corresponding subscription is inactive, and checks both requested channels.
- GitHub Actions run 338 completed successfully for the five communication entitlement API tests and the complete repository suite.
- These tests do not verify live subscription SQL, provider delivery, retry execution, or concurrent cross-tenant delivery.

## Initial document designer backend foundation — 7 December 2026

- Added `src/utils/documentTemplate.js`, a strict schema-v1 validator for declarative templates.
- Supported component types are text, image, table, divider, and spacer. Bindings, table fields, style tokens, visibility operators, IDs, asset references, and payload size are allowlisted/bounded.
- Unknown properties and arbitrary HTML/CSS/JavaScript or data paths are rejected.
- Added focused tests for valid templates, invalid bindings, unsupported components, unknown properties, asset allowlists, duplicate IDs, payload size, and visibility rules.
- This is not a complete document designer: CRUD APIs, PostgreSQL persistence, immutable published versions, tenant-authorized asset loading, preview, and PDF rendering remain unfinished.


## Document designer persistence and lifecycle APIs — 7 December 2026

- Registered `document_designer` as an optional SaaS feature with the canonical `/api/document-templates` route mapping.
- Implemented tenant-scoped template creation/list/detail, draft-version updates, validation, immutable publication, new draft version creation from the latest published version, and archive operations.
- All template APIs require school-admin authorization and an active document-designer entitlement.
- Added a staged migration with tenant RLS, composite school/template ownership, and a database trigger protecting published versions from update/delete.
- Added HTTP-level tests for creation, validation/publication, immutable version behaviour, entitlement denial, and rejection of image references until tenant asset storage is available.
- The migration has not been executed. CI verification for this milestone is pending. Preview, tenant asset upload, data-binding resolution, rendering, generated-document records, and PDF delivery remain unfinished.


## CI verification — document template lifecycle APIs

- GitHub Actions run 357 passed JavaScript syntax validation and the complete repository test suite: 47 passed, 0 failed.
- Five HTTP-level tests cover template creation, draft validation/publication, published-version immutability, creation of the next draft version, feature-entitlement denial, and image-reference rejection before tenant asset storage exists.
- The document-template SQL migration is staged only. No database connection, migration, seed, or deployment was performed.
- Next document-designer milestones: tenant-scoped asset registry/upload, safe preview and approved binding resolution, then PDF rendering and generated-document history. Before rollout, validate the staged migration and trigger/RLS behaviour against an authorized disposable PostgreSQL copy.


## Feature-order revision concurrency safeguard — 7 December 2026

- School feature-order creation now obtains a transaction-scoped PostgreSQL advisory lock keyed by school ID, academic year, and term before reading the current revision.
- This closes the empty-row race in which two first-time order requests could both calculate revision 1 before either insert became visible.
- Added an HTTP API test confirming the lock is requested before the existing-order/revision lookup.
- GitHub Actions run 363 passed syntax validation and the full test suite: 48 passed, 0 failed.
- The test verifies lock-key construction and query order, not real concurrent PostgreSQL lock behaviour. Validate that behaviour on a disposable PostgreSQL database before release.


## Academic optional-module entitlement API tests — 7 December 2026

- Refactored the examination papers, attendance, and school analytics routers into dependency-injected factories while preserving their default PostgreSQL-backed exports.
- Added HTTP-level allow/deny tests for all three route groups, verifying each router checks its canonical feature key before route handling.
- GitHub Actions run 372 completed successfully: JavaScript syntax validation passed and `npm test` reported 54 passed, 0 failed.
- These tests validate middleware wiring and route-level denial/allowance with injected gates; they do not query live subscriptions or verify PostgreSQL RLS. The entitlement lookup remains covered separately by middleware tests.


## CI verification — academic optional-module entitlement gates

- GitHub Actions run 372 passed JavaScript syntax validation and the full repository suite: 54 passed, 0 failed.
- The six new HTTP tests exercise inactive-denial and active-pass-through behaviour for examination papers, attendance, and school analytics.
- The routers use injectable entitlement middleware factories in tests; normal app imports continue using the production entitlement lookup.
- These are middleware wiring tests, not PostgreSQL subscription or RLS integration tests.


## Safe document binding resolution — 8 December 2026

- Implemented pure schema-v1 binding resolution for approved text bindings, visibility conditions, and subject-result table fields.
- Resolution reads only own properties from a caller-supplied data object, rejects object-valued fields, and caps table output at 1,000 rows. It does not query the database or establish tenant authorization; callers must supply already-authorized, tenant-scoped data.
- Added focused unit tests. CI must verify the new tests before the milestone is considered CI-verified.
- Asset upload is intentionally blocked pending selection/configuration of a real storage provider; the API must not accept arbitrary external URLs or pretend metadata registration is file upload.
- Next: build a tenant-scoped data-assembly service with explicit per-document-type query contracts and tests, then preview/rendering. Asset upload and PDF delivery remain dependent on storage and renderer decisions.


## Safe HTML preview renderer — 8 December 2026

- Added deterministic HTML output on top of the approved binding resolver. All user-controlled text is escaped; CSS is generated only from validated page and typography values.
- Text, visibility, tables, dividers, and spacers are supported. Image components fail closed pending tenant-scoped asset storage.
- Added renderer tests for HTML injection payloads, safe style generation, table rendering, visibility, and unsupported image assets. CI must verify these additions.
- Next: introduce an HTTP preview endpoint that assembles authorized tenant data through explicit per-document-type contracts; only then connect a browser/PDF renderer and generated-document history. Do not expose arbitrary template/data payload rendering to unauthenticated users.


## Authenticated sample document preview — 8 December 2026

- Added a school-admin and entitlement-protected preview endpoint for stored template versions. It loads by current school ID, template ID, and version ID, then renders representative sample data without querying real student records.
- Added HTTP tests for successful draft preview and school-scoped not-found behaviour. Preview output is marked as sample data; no official document is generated.
- Next: build tenant-authorized data assembly for real report-card records and a frontend sandboxed preview surface. Asset storage and PDF/history remain separate dependencies.


## Tenant-authorized report-card data assembly — 8 December 2026

- Added a mapper from the existing report-card calculation result into the approved Document Designer bindings and an exported assembler that reuses report approval, roster, score, attendance, and report-extra rules.
- Added an authenticated school-admin preview endpoint for report-card templates. Template and version reads include current-school predicates; request data is limited to class/student/period identifiers and is not accepted as arbitrary report content.
- Added mapper unit tests and HTTP tests with an injected report builder. Real PostgreSQL/RLS and two-school isolation still require disposable-database integration tests.
- The development.behaviour binding is intentionally blank because no canonical behaviour aggregate exists in the report model; do not infer one from unrelated trait ratings.
- Next: extend the same explicit contracts to the other document types only after their source data and authorization rules are audited. Build browser sandbox/preview UI and PDF generation only after storage and renderer deployment decisions.


## CI verification — report-card preview integration — 8 December 2026

- GitHub Actions run 395 passed JavaScript syntax validation and all 69 repository tests.
- New coverage includes report-card binding mapping and authenticated preview API behaviour. The report-builder dependency is injected in HTTP tests; live PostgreSQL, RLS, and two-school isolation remain unverified.
- No database, migration, seed, or deployment operation was performed.


## Direct pool and destructive script safeguards — 8 December 2026

- Audited direct pool calls: request handlers use tenant-aware database helpers; direct pool access is confined to startup/operational paths in the reviewed matches.
- The legacy initializer now refuses multi-tenant schemas and requires explicit opt-in for an empty legacy single-school database. The demo seeder refuses production and requires ALLOW_DEMO_RESET=true. The HTTP demo-reset route remains disabled.
- Platform-admin bootstrap now commits identity lookup, privilege grant, and audit record atomically.
- Added unit tests for safety guards. No DB operations or script execution were performed.
- Next: audit transaction callback query usage and background-job tenant context; then continue route-by-route tenant relationship and SQL parameter review.


## CI verification — direct pool and destructive script safeguards — 8 December 2026

- GitHub Actions run 407 passed JavaScript syntax validation and the full Node test suite: 73 passed, 0 failed.
- New tests cover production denial for demo seeding, required explicit reset opt-in, multi-tenant schema rejection by the legacy initializer, and explicit legacy initializer opt-in.
- Platform-admin bootstrap now uses one transaction for user lookup, privilege grant, and audit event.
- This CI run does not execute the operational scripts or connect to PostgreSQL. No database, migration, seed, or deployment operation was performed.


## Transaction callback client consistency — 8 December 2026

- Fixed the results workflow's sheet-description helper to use the supplied transaction client inside draft-save, submit, and correction transactions, avoiding separate nested tenant transactions for audit descriptions.
- Added a focused test for transaction-client usage and tenant parameter ordering.
- Continue the callback/helper audit across the remaining routes and services; no PostgreSQL integration or database operation was performed.


## CI verification — transaction client consistency — 8 December 2026

- GitHub Actions run 414 passed JavaScript syntax validation and the full test suite: 74 passed, 0 failed.
- The new test verifies result sheet description queries use the supplied transaction client and current tenant ID when called inside a transaction.
- This is a focused helper test, not a full audit of every transaction callback or a PostgreSQL/RLS integration test.
- No database connection, migration, seed, or deployment was performed.


## Tenant-aware business-key uniqueness — 8 December 2026

- Added a staged migration to convert 13 global school-owned business-key unique constraints into school-scoped composite unique constraints.
- The migration preserves global user-email uniqueness, checks prerequisite tenant columns/tables, and drops only exact legacy unique constraints before adding tenant-aware keys.
- Added static coverage tests. The migration remains unexecuted and is not wired into the migration runner.
- Next: define composite tenant foreign keys for school-owned relationships and validate both migrations against an authorized disposable PostgreSQL copy before any rollout.


## Core academic composite tenant foreign keys — 8 December 2026

- Added a staged migration with same-school composite FKs for class/subject/student, teacher assignment, and assessment relationships.
- Added 12 relationships and the composite parent keys required by PostgreSQL. Existing single-column FKs remain to preserve delete semantics; composite constraints are deferrable.
- Added static coverage tests only. No database migration was executed.
- Next: extend composite relationship enforcement to attendance, examinations, report records, messaging, and the remaining tenant-owned tables; then validate all staged migrations on an authorized disposable PostgreSQL database.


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

- Public branding already required an explicit school code, but its settings lookup lacked RLS tenant context. It now resolves the active school first and reads its settings under runWithTenantContext(schoolId).
- Added tests for tenant context propagation and missing/inactive school behaviour. CI verification is pending.
- Host/domain-based school resolution remains separate and is not silently inferred from the request host.


## CI verification — public branding tenant context — 8 December 2026

- GitHub Actions run 448 passed JavaScript syntax validation and the full test suite: 87 passed, 0 failed.
- New tests verify public branding resolves the school globally, then reads settings only inside the resolved school's tenant context; unknown/inactive schools and missing settings fail closed.
- This is mocked context coverage, not a live PostgreSQL/RLS integration test.
- No database, migration, seed, or deployment operation was performed.


## Tenant-aware upsert compatibility — 8 December 2026

- Updated all runtime upsert conflict targets affected by the tenant business-key migration: assessments, assessment sheets, attendance, announcement deliveries, and term attendance.
- Added static tests that verify the seven conflict targets include school_id.
- No SQL or database operation was performed. Continue the static migration-to-query compatibility audit before any PostgreSQL validation.


## CI verification — tenant-aware upsert targets — 8 December 2026

- GitHub Actions run 463 passed JavaScript syntax validation and the full test suite: 89 passed, 0 failed.
- Static tests verify the seven runtime ON CONFLICT targets now include school_id and align with the staged tenant-scoped business-key constraints.
- These tests do not run the migrations or prove PostgreSQL conflict inference. No database, migration, seed, or deployment operation was performed.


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


## Document Designer PDFKit preview milestone — 8 December 2026

- Added a safe PDFKit fallback for validated one-column schema-v1 templates using text, tables, dividers, and spacers.
- Added a tenant-scoped report-card PDF preview endpoint that uses the official report data assembler and returns an in-memory PDF with `Cache-Control: no-store`. It does not create generated-document history.
- Images and multi-column layouts fail closed; tenant asset storage, full Chromium rendering, and persisted generated-document history remain unfinished.
- GitHub Actions run 560 passed 110 tests, 0 failed. No database or deployment operation was performed.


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


## Disposable PostgreSQL tenant validation — 8 December 2026

- Added an isolated PostgreSQL 16 GitHub Actions service job and a guarded integration-test command. It accepts only a local `nextech_test` database URL and rejects hosted, production, Sava, and Neon identifiers.
- The job builds the legacy schema from scratch, applies the staged tenant migrations in dependency order, checks forced RLS and tenant policies across tenant tables, checks composite tenant foreign keys and association keys, and tests two-school RLS read/insert isolation with a restricted database role.
- The harness does not use database secrets and does not connect to or modify any existing school database. The application migration runner remains unchanged.
- GitHub Actions run 620 passed: 121 unit tests (0 failed) and the disposable PostgreSQL 16 migration/RLS job. The clean-schema run applied all eight staged migrations, verified 43 forced-RLS tenant tables, 44 composite tenant foreign keys, four association primary keys, and two-school read/insert isolation. A restricted application login also exercised the real `src/db.js` tenant query helper and verified the transaction-local tenant setting resets before a pooled connection is reused. Populated legacy-data backfill, rollback/delete-action semantics, production connection-pool deployment, and broad application-query integration remain future work. Migrations are still not wired into the production runner.



## Verification — legacy tenant backfill and platform portal foundation — 8 December 2026

- Backend GitHub Actions run 625 passed on commit c6574305cef92a35e8605b4b98a17f79cc39da79. It created a disposable PostgreSQL 16 database, applied the legacy schema, inserted representative pre-migration school/user/class/subject/student/assessment/attendance/announcement records, applied all seven staged tenant/billing/document migrations, and asserted legacy identity and record preservation after backfill.
- The same run verified forced RLS on 43 tenant tables, 44 composite tenant foreign keys, four tenant-scoped association primary keys, two-school RLS read/insert isolation, and the production tenant-aware query helper's pooled-connection tenant reset.
- This validates migration semantics for the fixture, not every legacy data shape or every application route. Migrations remain staged and are not wired into the production migration runner.
- Added a separate frontend platform login and dashboard for schools, feature catalogue, pending payment reviews, and audit logs. It uses a distinct platform token key and the existing platform-only API paths; school login/session behavior was not changed.
- Added frontend JavaScript module syntax CI. Browser workflow tests, tenant domain resolution, invitation delivery, and production deployment remain outstanding.


## SaaS school membership controls — 8 December 2026

- Added platform-only, school-scoped membership listing with role/status filters and pagination.
- Added audited membership status changes for a selected school. A final active school administrator cannot be disabled or moved to a non-active state, preventing accidental loss of school-level administration.
- Added frontend school-detail/membership view with guarded enable/disable actions.
- Backend GitHub Actions run 632 passed JavaScript validation and all 124 automated tests. The three new HTTP tests cover scoped listing/pagination, audited membership changes, and the last-active-administrator safeguard. The disposable PostgreSQL migration/RLS job also passed.
- Frontend static JavaScript syntax workflow passed for the dashboard changes. No browser automation or production deployment has been performed.


## Subscription expiry automation foundation — 8 December 2026

- Added a tenant-aware expiry service that enumerates schools globally, enters each tenant context independently, and expires only active subscriptions whose expiry timestamp has passed. Each changed subscription creates a school-scoped expiry event in the same transaction.
- The service is idempotent by status transition and isolates failures per school; the job reports failed tenant IDs and exits nonzero so an external scheduler can retry.
- Added guarded CLI entry point npm run billing:expire-subscriptions. It refuses to run unless RUN_FEATURE_EXPIRY_JOB=true; .env.example defaults the flag to false.
- GitHub Actions run 640 passed JavaScript validation, 126 automated tests, and the disposable PostgreSQL tenant migration/RLS integration job. The expiry service unit tests verify tenant-by-tenant execution, changed-row counting, and continuation after an individual tenant failure.
- The job is implemented but not scheduled or executed against any database. The eventual scheduler must use a dedicated approved environment and secret set. Payment-provider verification, renewals, and expiry notifications remain open.


## PostgreSQL verification of subscription expiry — 8 December 2026

- Extended the disposable PostgreSQL 16 integration job to seed expired and future-dated subscriptions for two schools, then run the real expiry service through the production database helper using the restricted non-owner application role.
- CI verifies two expired subscriptions transition to expired, two matching school-scoped expiry events are written, the future subscription remains active, and the tenant processing summary has no failures.
- GitHub Actions run 644 passed the JavaScript/unit-test job (126 passed, 0 failed) and the disposable PostgreSQL migration/RLS/expiry integration job. This remains an ephemeral CI database only; no existing Neon database was accessed.
- The scheduler command is still not attached to a recurring host schedule and has not been run against staging or production.


## Messaging delivery reliability test coverage — 8 December 2026

- Added deterministic tests for the shared email/SMS delivery engine: provider partial success, address-level rejection, fatal account errors, rate-limit handling, quota truncation, repeated block failures, and reset of the consecutive-failure counter after a successful block.
- Existing tenant-context tests continue to cover tenant capture/re-establishment and cross-tenant job isolation. Existing queue and provider integrations remain configured for Brevo/Gmail email and TextFlow SMS.
- GitHub Actions run 648 passed all 132 automated tests and the disposable PostgreSQL migration/RLS/subscription-expiry integration job.
- Remaining messaging work includes real provider sandbox tests, delivery callback/status reconciliation, durable attempts/idempotency for the provider-accepted-but-database-write-failed edge case, and operational monitoring/alerts.


## Global identity and school-membership RLS plus Express authentication E2E — 8 December 2026

- Added migration 20261213_nextech_identity_rls.sql. The global users table and school_memberships table now use forced RLS with explicit policy paths; the application role receives no BYPASSRLS privilege.
- Database contexts are transaction-local: school tenant context, narrowly scoped identity-lookup context for school-admin/teacher provisioning, and platform-auth context for platform operations. The database helper resets these flags at transaction end.
- School login first resolves an active school code, then checks the user's membership inside that tenant context. Platform login and platform API requests use the separate platform context. User creation routes and the one-time platform bootstrap use their explicit permitted contexts.
- GitHub Actions run 665 passed all 139 unit/API tests and the disposable PostgreSQL 16 integration job.
- The integration test used the restricted non-owner, non-BYPASSRLS role and exercised the actual Express app: one global user logged into two different schools through two memberships; each token resolved to its own school; platform login produced a platform-only token; the platform token was denied school-only APIs; a platform identity could not use school login; and disabling a school membership immediately invalidated its existing token.
- This closes the global identity RLS issue found by the E2E test without granting blanket RLS bypass. Production migrations remain staged and have not been run on existing school databases.


## Disposable academic workflow E2E — class and student admission — 8 December 2026

- Extended the PostgreSQL 16 integration job to start the actual Express application against the restricted non-owner, non-BYPASSRLS app role.
- School A and School B received separate seeded classes. Authenticated requests proved each school lists only its own class; School A created a class and School B could not see it.
- School A then created a student in its new class. The API stored the admission number exactly as entered (0001); School B's student list did not expose the record.
- The same integration run retained checks for two-school login, platform identity separation, membership revocation, tenant RLS, and subscription expiry.
- GitHub Actions run 681 passed the unit/syntax job and the disposable PostgreSQL integration job. This is real API/database E2E for selected class and student workflows, not yet the full academic workflow matrix or browser automation.


## AI foundation milestone — 8 December 2026

- Created the `testing` development branch from the current `main` production baseline; implementation commits are isolated from `main`.
- Added a server-side Gemini provider adapter pinned to `gemini-3.8-flash`, with no paid-model or alternate-provider fallback.
- AI remains disabled by default. A server-side `GEMINI_API_KEY` and explicit `AI_ENABLED=true` are required before any provider request can occur.
- Added strict de-identified report-comment context validation and a versioned draft-only prompt.
- Added environment documentation and privacy restrictions. Google's Free tier may use submitted content to improve its products, so identifiable/confidential student data must not be sent.
- Added mocked provider tests for API-key handling, model allowlisting, request shape, quota exhaustion, error redaction, and strict input validation.
- No API key was configured, no live provider request was made, and no database, migration, seed, production branch, or deployment was touched.
- Next: run CI on this branch; then implement school opt-in/entitlement checks, tenant-scoped academic context assembly, persistent draft lifecycle and teacher approval before connecting the frontend.

- Pull request #19 is open and ready for review against `main`; repository CI is configured for pull requests targeting `main`. The new PR head is awaiting its automated checks. No merge or deployment is authorized by this step.


## AI persistence and optional-feature milestone — 8 December 2026

- Registered `ai_assistant` as an optional SaaS feature key; schools must have an active subscription before AI routes are exposed.
- Added staged migration `20261214_nextech_ai_assistant.sql` for explicit school opt-in, tenant-owned comment drafts, approval records, and usage metadata.
- The migration pins provider/model values, stores only a context fingerprint (not raw prompts or API keys), adds same-school student/class/draft composite foreign keys, and applies forced tenant RLS to all four AI tables.
- Added migration/feature-registry tests and included the AI tables in the disposable PostgreSQL RLS integration harness, including a cross-tenant AI-settings insert denial check.
- The migration is not executed against any database. PostgreSQL integration and repository CI results remain pending; no CI run/status is currently visible for PR #19.
- Implemented authenticated `/api/ai` routes for school opt-in/opt-out, academic-context draft generation, listing/viewing, teacher edits, regeneration, approval, and discard.
- AI context is assembled server-side from tenant-scoped assessment rows after class-assignment, student-period, school-opt-in, and active-feature checks. Only de-identified class/academic summaries are sent to Gemini; student IDs are used only for tenant-local persistence.
- Added a serialized per-school monthly request allowance (default 50, configurable with `AI_MONTHLY_REQUEST_LIMIT`) plus platform-wide atomic Gemini request buckets shared across all schools and API instances: default 10 requests/minute and 100/day (`AI_GLOBAL_REQUESTS_PER_MINUTE`, `AI_GLOBAL_REQUESTS_PER_DAY`). The global table contains no school/user data and is protected by a dedicated RLS context flag; these are Nextech safety caps, not Google's published quota values, and must be tuned below the actual Google AI Studio project limits.
- Backend GitHub Actions run 782 passed JavaScript syntax validation, all 157 unit/API tests, and disposable PostgreSQL 16 migration/RLS integration for the shared quota table.
- Teacher approval now atomically stores the exact final wording in `ai_comment_approvals` and writes it to `report_head_teacher_comments` for the same school, student, class, year and term. The report builder loads that saved comment and uses it in the Head Teacher's Comment field, while retaining the deterministic generated comment as fallback.
- Backend GitHub Actions run 754 passed JavaScript syntax validation, all 155 unit/API tests, and the disposable PostgreSQL 16 tenant migration/RLS integration. This validates the staged AI migration in disposable CI only; it has not been applied to a school database.
- Implemented the frontend AI panel on `My-school-frontend:testing-environment`: school administrators can review the Gemini Free-tier notice and enable/disable AI; teachers can generate, reopen, edit, save, regenerate, approve/publish, and discard Head Teacher comment drafts from each student record. The report PDF cache is invalidated after publication.
- Frontend GitHub Actions run 31 passed JavaScript syntax validation. No browser E2E was run, and the frontend still points to its existing testing API host; this UI is not live until the backend branch, migration, and Gemini secret are deployed/configured.
- Added API tests for explicit school opt-in, academic-context minimization, unexpected student-field rejection, and global quota rejection before provider invocation. Backend GitHub Actions run 806 passed all 157 tests and disposable PostgreSQL 16 migration/RLS integration. The database integration now exercises the real `/api/ai` router against a disposable tenant database with an injected fake provider: it verifies active feature entitlement, school opt-in, academic context assembly, de-identified provider prompts, draft approval write-through, global minute/day reservations, usage logging, and cross-tenant student denial.
- No Gemini key was configured, no live provider request was made, no staged migration was executed, and no production deployment or merge occurred.


## Shared Gemini quota protection — 8 December 2026

- Added staged migration `20261215_nextech_ai_platform_quota.sql` for a global, provider/model-scoped request bucket table with minute and day windows.
- Every AI generation atomically reserves both shared buckets before calling Gemini. The counters are shared across schools and backend instances, and global quota denial returns HTTP 429 without a provider call.
- The global quota table contains no school/user identifiers. Forced RLS requires the dedicated `app.ai_quota_context` flag; tenant tables remain protected by their own `app.tenant_id` policies.
- Default Nextech safety caps: 10 requests per minute and 100 per day. Both are configurable with `AI_GLOBAL_REQUESTS_PER_MINUTE` and `AI_GLOBAL_REQUESTS_PER_DAY`; these are application caps, not Google's published quotas.
- Backend GitHub Actions run 782 passed syntax validation, 157 unit/API tests, and the disposable PostgreSQL 16 migration/RLS integration.
- The migration remains staged. No existing school database, production deployment, or live Gemini key was touched.
