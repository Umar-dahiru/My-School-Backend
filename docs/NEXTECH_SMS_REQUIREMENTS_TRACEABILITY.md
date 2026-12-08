# Nextech SMS — Requirements Traceability Matrix

**Purpose:** Connect approved product direction to documentation, repository evidence, and outstanding validation.  
**Status:** Working traceability baseline; product owner approval is still required for the role/permission matrix and unresolved product decisions.

| ID | Requirement area | Product requirement | Documentation | Current implementation status |
|---|---|---|---|---|
| NXT-001 | Product identity | Nextech SMS is a multi-tenant school-management SaaS | Master Project Documentation | Product identity and SaaS direction documented |
| NXT-002 | Tenant onboarding | Platform creates a school tenant and unique school code | Master Project Documentation; SaaS Admin Guide | School provisioning, unique-code checks/rotation, code history, and platform audit APIs exist; tenant foundation migration remains staged and unexecuted |
| NXT-003 | School sign-in | School Code + Email + Password | Master Project Documentation; API Reference | School-code login, membership-bound JWTs, per-request membership revalidation, and public branding tenant resolution implemented; database/RLS integration tests remain outstanding |
| NXT-004 | Platform sign-in | Separate global platform-admin login | Master Project Documentation; API Reference; Operations Runbook | Separate login/token path, platform APIs, audit events, and guarded global-only bootstrap CLI implemented; frontend platform dashboard and database integration validation remain outstanding |
| NXT-005 | Global identity | A global user may have memberships in multiple schools | Master Project Documentation; ERD | Global users and school memberships implemented; platform identities are separated from school memberships in creation, login, and token revalidation; cross-school PostgreSQL tests remain outstanding |
| NXT-006 | School roles | School roles belong to memberships, not global user role | Role Permission Matrix | Membership-based role enforcement implemented in core APIs; role matrix still requires product-owner approval and broader permission tests |
| NXT-007 | Teacher profile | Employment details are school-specific | Database Dictionary; ERD | School-specific teacher profile and assignment handling implemented; composite FK migration staged, not PostgreSQL-validated |
| NXT-008 | Tenant isolation | Every school-owned record and query is tenant-scoped | Tenant Isolation Audit; ERD | Tenant context and explicit scoping implemented; GitHub Actions run 615 applied the staged tenant migrations on a fresh disposable PostgreSQL 16 schema and verified forced RLS on 43 tenant tables plus two-school read/insert isolation on school_feature_orders; populated legacy-data, full-query, pooled-role, and delete-action validation remain open |
| NXT-009 | Academic structure | Nursery, Primary, JSS, SSS, classes, subjects, assignments | Master Project Documentation; API Reference | Academic APIs and school-scoped class/subject/assignment logic exist; tenant-aware unique/FK migrations are staged and require database validation |
| NXT-010 | Student management | Student records, admissions, imports, class history | School Admin Guide; API Reference | Student/admission/class-history APIs and section-specific admission prefixes are implemented; tenant uniqueness and composite relationships are staged; end-to-end tenant tests remain outstanding |
| NXT-011 | Assessment/results | CA/exam scores, submission, review, correction history | Master Project Documentation; API Reference | Assessment sheets, drafts, official scores, review/correction workflows, and tenant-aware upserts exist; migration and full PostgreSQL cross-tenant validation remain outstanding |
| NXT-012 | Attendance | Daily and term attendance with correction approvals | Master Project Documentation; API Reference | Daily attendance, term attendance summaries, and edit-request workflows exist with reviewed school-scoped queries; composite constraints are staged; PostgreSQL/RLS tests remain outstanding |
| NXT-013 | Reports | Report cards, configuration, PDF/ZIP output, snapshots | Master Project Documentation; API Reference | Report-card configuration, report data, development ratings, head-teacher comments/signatures, and existing report exports exist; school-scoped report keys and relationships are staged; designer PDF output and full export validation remain outstanding |
| NXT-014 | Optional features | Schools request optional features with per-term prices | Master Project Documentation; SaaS Admin Guide; Feature Billing Design | Feature catalogue, school order APIs, server-calculated totals, immutable price snapshots, and order revisions implemented; billing migration successfully applied in disposable PostgreSQL 16 CI, with RLS verified on its school order table; production database rollout remains blocked |
| NXT-015 | Payment approval | SaaS admin approves/rejects activation requests | SaaS Admin Guide; Feature Billing Design | Payment-reference submission and SaaS Admin approval/rejection APIs implemented and HTTP-tested; provider verification and database transaction validation outstanding |
| NXT-016 | Feature lifecycle | Activation, expiry, renewal without data deletion | Master Project Documentation; SaaS Admin Guide | Subscription activation, lazy expiry, fail-closed term resolution, and entitlement middleware implemented; automated renewal and scheduled expiry remain outstanding |
| NXT-017 | Document designer | Validated versioned templates and safe data bindings | Master Project Documentation; Document Designer Design | Tenant-scoped template CRUD, strict schema validation, draft/published lifecycle, approved bindings, safe HTML rendering, sample/report-card preview, and in-memory report-card PDF preview implemented; asset upload/storage and generated-document history remain outstanding |
| NXT-018 | PDF renderer | Puppeteer/Chromium renderer with PDFKit fallback | Master Project Documentation; Document Designer Design | PDFKit fallback supports one-column text/table/divider/spacer templates and tenant-scoped report-card PDF preview; image/multi-column support, Chromium rendering, and generated-document history remain outstanding |
| NXT-019 | AI comments | AI drafts report comments; teacher reviews and approves | Master Project Documentation; School Admin Guide | Requirements documented; provider, student-data handling, and retention decisions remain unresolved; implementation not started |
| NXT-020 | Messaging | Tenant-specific announcements, email, SMS, attachments | Tenant Isolation Audit; API Reference | Tenant-scoped announcements and delivery queues exist; background jobs explicitly capture/re-establish tenant context; SMS/email module gates exist; provider callbacks, retries, attachments, and two-school worker tests remain outstanding |
| NXT-021 | Security audit | Audit sensitive actions and platform operations | Master Project Documentation; Operations Runbook | School activity logs and transactional platform audit events exist; coverage, retention, and operator review procedures need further validation |
| NXT-022 | Data preservation | Preserve IDs, scores, attendance, reports, and history | Operations Runbook; Implementation Status | Tenant foundation and follow-on migrations are staged; no migration or data conversion has been executed or validated |
| NXT-023 | Environment separation | Keep Sava1, Sava2, and Cloudflare DB separate | Operations Runbook; Environment Configuration | Environment separation rules documented; no database access or modification performed |
| NXT-024 | Release safety | No release before tenant tests and migration validation | Operations Runbook; Implementation Status | Release remains blocked pending populated legacy-data migration rehearsal, rollback/delete-action tests, pooled-connection and broad route/query isolation evidence, and operational backup/recovery readiness |

## Acceptance evidence

For each requirement, the implementation team must attach:
- Relevant commit(s) and source files.
- Automated test names/results.
- Migration/schema verification evidence, where applicable.
- Cross-tenant test evidence for tenant-owned behavior.
- Product-owner approval for product/permission decisions.
- Release approval for deployment-related requirements.

## Current release decision

The multi-tenant implementation is **not production-ready**. GitHub Actions run 620 passed 121 unit tests and a new disposable PostgreSQL 16 integration job. The integration job successfully applied the baseline schema and seven staged tenant migrations, checked 43 forced-RLS tenant tables, 44 composite tenant foreign keys, four association primary keys, and exercised two-school RLS read/insert isolation on a school-owned billing table. It is meaningful database evidence, but does not validate a populated legacy-school backfill, all tenant-owned queries, pooled app-role configuration, rollback/delete actions, or production operations.

The principal release blockers are:
1. Staged migrations have not been executed against a disposable copy of the exact legacy schema.
2. PostgreSQL composite foreign keys, tenant-aware uniqueness, RLS policies, transaction rollback, and concurrency need integration tests.
3. Full route/service/export/background-worker tenant audit and two-school read/write tests remain incomplete.
4. Document Designer asset storage, PDF generation, and generated-document history remain unfinished.
5. AI report-card comments, payment-provider verification, and automated subscription renewal remain unfinished.

No staging or production database has been accessed, migrated, seeded, reset, or deployed as part of this implementation work.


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


## Additional verified controls — 8 December 2026

| Requirement | Verification | Status |
|---|---|---|
| NXT-025 Global identity RLS | Forced RLS on users with membership, identity-lookup, and platform context policies; no BYPASSRLS grant | Verified in disposable PostgreSQL CI |
| NXT-026 School membership RLS | Forced RLS on school_memberships scoped to tenant or platform context | Verified in disposable PostgreSQL CI |
| NXT-027 School authentication | Express login tested for the same global user in two schools; tokens resolve to separate school and membership IDs | Verified in disposable PostgreSQL CI |
| NXT-028 Platform identity separation | Platform login tested; platform token denied from school-only API; platform identity denied school login | Verified in disposable PostgreSQL CI |
| NXT-029 Membership revocation | Disabling a school membership invalidates an existing token on the next request | Verified in disposable PostgreSQL CI |
| NXT-030 Subscription expiry | Two expired subscriptions updated and expiry events recorded; future subscription remains active | Verified in disposable PostgreSQL CI |

GitHub Actions run 665 passed 139 automated tests and the disposable PostgreSQL integration job. This does not imply production migration or deployment approval.
