# Nextech SMS — Requirements Traceability Matrix

**Purpose:** Connect approved product direction to documentation, repository evidence, and outstanding validation.  
**Status:** Working traceability baseline; product owner approval is still required for the role/permission matrix and unresolved product decisions.

| ID | Requirement area | Product requirement | Documentation | Current implementation status |
|---|---|---|---|---|
| NXT-001 | Product identity | Nextech SMS is a multi-tenant school-management SaaS | Master Project Documentation | Product identity and SaaS direction documented |
| NXT-002 | Tenant onboarding | Platform creates a school tenant and unique school code | Master Project Documentation; SaaS Admin Guide | School provisioning, unique-code checks/rotation, code history, audit APIs, membership controls, and initial SaaS Admin frontend exist; eight migrations passed disposable PostgreSQL CI but remain unapplied to live environments |
| NXT-003 | School sign-in | School Code + Email + Password | Master Project Documentation; API Reference | School-code login, membership-bound JWTs, per-request revalidation, and public branding tenant resolution implemented; actual Express login tested for two schools with a restricted non-BYPASSRLS role |
| NXT-004 | Platform sign-in | Separate global platform-admin login | Master Project Documentation; API Reference; Operations Runbook | Separate login/token path, platform APIs, audit events, guarded global-only bootstrap CLI, and initial frontend dashboard implemented; actual platform login and school-route denial tested in disposable PostgreSQL |
| NXT-005 | Global identity | A global user may have memberships in multiple schools | Master Project Documentation; ERD | Global users and school memberships use forced RLS and explicit tenant/platform contexts; same global identity successfully logged into two schools with separate membership-bound tokens in PostgreSQL/Express integration |
| NXT-006 | School roles | School roles belong to memberships, not global user role | Role Permission Matrix | Membership-based role enforcement implemented in core APIs; role matrix still requires product-owner approval and broader permission tests |
| NXT-007 | Teacher profile | Employment details are school-specific | Database Dictionary; ERD | School-specific teacher profile and assignment handling implemented; composite FKs and identity RLS passed disposable PostgreSQL migration validation; production rollout remains outstanding |
| NXT-008 | Tenant isolation | Every school-owned record and query is tenant-scoped | Tenant Isolation Audit; ERD | Tenant context and explicit scoping implemented; GitHub Actions run 665 applied eight migrations to a disposable PostgreSQL 16 database with representative legacy records, verified 43 tenant tables plus global identity/membership RLS, 44 composite FKs, four association keys, two-school isolation, pooled-context reset, expiry SQL, and Express two-school/platform auth; exhaustive route/delete/rollback and production-role validation remain open |
| NXT-009 | Academic structure | Nursery, Primary, JSS, SSS, classes, subjects, assignments | Master Project Documentation; API Reference | Academic APIs and school-scoped class/subject/assignment logic exist; tenant-aware unique/FK migrations passed disposable PostgreSQL validation; full academic browser workflows and production rollout remain outstanding |
| NXT-010 | Student management | Student records, admissions, imports, class history | School Admin Guide; API Reference | Student/admission/class-history APIs and section-specific admission prefixes are implemented; tenant uniqueness and composite relationships passed disposable PostgreSQL validation; full import/promotion academic workflows and browser E2E remain outstanding |
| NXT-011 | Assessment/results | CA/exam scores, submission, review, correction history | Master Project Documentation; API Reference | Assessment sheets, drafts, official scores, review/correction workflows, and tenant-aware upserts exist; representative legacy backfill and PostgreSQL cross-tenant checks passed; comprehensive academic API/role workflows remain outstanding |
| NXT-012 | Attendance | Daily and term attendance with correction approvals | Master Project Documentation; API Reference | Daily attendance, term attendance summaries, and edit-request workflows exist with reviewed school-scoped queries; composite constraints and forced RLS passed disposable PostgreSQL integration; full attendance approval/browser workflows remain outstanding |
| NXT-013 | Reports | Report cards, configuration, PDF/ZIP output, snapshots | Master Project Documentation; API Reference | Report-card configuration, report data, development ratings, head-teacher comments/signatures, and existing report exports exist; school-scoped report keys and relationships are staged; designer PDF output and full export validation remain outstanding |
| NXT-014 | Optional features | Schools request optional features with per-term prices | Master Project Documentation; SaaS Admin Guide; Feature Billing Design | Feature catalogue, school orders, immutable price snapshots, manual payment review, subscription activation, selected entitlement gates, and tenant-aware expiry implemented; disposable PostgreSQL verifies billing RLS and expiry events; payment provider, scheduled deployment, renewal, and production rollout remain open |
| NXT-015 | Payment approval | SaaS admin approves/rejects activation requests | SaaS Admin Guide; Feature Billing Design | Payment-reference submission and SaaS Admin approval/rejection APIs implemented and HTTP-tested; disposable PostgreSQL expiry/order/RLS tests pass; provider verification and reconciliation remain outstanding |
| NXT-016 | Feature lifecycle | Activation, expiry, renewal without data deletion | Master Project Documentation; SaaS Admin Guide | Subscription activation, fail-closed term resolution, selected entitlement gates, and tenant-aware expiry job implemented and PostgreSQL-tested; recurring schedule, automated renewal, and notifications remain outstanding |
| NXT-017 | Document designer | Validated versioned templates and safe data bindings | Master Project Documentation; Document Designer Design | Tenant-scoped template CRUD, strict schema validation, draft/published lifecycle, approved bindings, safe HTML rendering, sample/report-card preview, and in-memory report-card PDF preview implemented; asset upload/storage and generated-document history remain outstanding |
| NXT-018 | PDF renderer | Puppeteer/Chromium renderer with PDFKit fallback | Master Project Documentation; Document Designer Design | PDFKit fallback supports one-column text/table/divider/spacer templates and tenant-scoped report-card PDF preview; image/multi-column support, Chromium rendering, and generated-document history remain outstanding |
| NXT-019 | AI comments | AI drafts report comments; teacher reviews and approves | Master Project Documentation; AI Report Comment Design | Free-tier Gemini adapter, strict de-identified academic context, optional-feature entitlement, school opt-in API, draft/edit/regenerate/approve/discard APIs, usage events and per-school monthly cap implemented on testing; frontend controls, global provider quota manager and full live-provider E2E remain outstanding; approval now writes to the official Head Teacher comment field |
| NXT-020 | Messaging | Tenant-specific announcements, email, SMS, attachments | Tenant Isolation Audit; API Reference | Tenant-scoped announcements/queues and background context isolation exist; delivery engine tests cover partial failures, rate limits, quotas, and recovery; provider sandbox/callback reconciliation, durable idempotency, attachments, and monitoring remain open |
| NXT-021 | Security audit | Audit sensitive actions and platform operations | Master Project Documentation; Operations Runbook | School activity logs and transactional platform audit events exist; coverage, retention, and operator review procedures need further validation |
| NXT-022 | Data preservation | Preserve IDs, scores, attendance, reports, and history | Operations Runbook; Implementation Status | Representative legacy data backfill and eight staged migrations passed disposable PostgreSQL CI; no existing school database or production data was migrated |
| NXT-023 | Environment separation | Keep Sava1, Sava2, and Cloudflare DB separate | Operations Runbook; Environment Configuration | Environment separation rules documented; no database access or modification performed |
| NXT-024 | Release safety | No release before tenant tests and migration validation | Operations Runbook; Implementation Status | Release remains blocked pending full academic/browser workflows, exhaustive route and delete/rollback review, production DB role rehearsal, monitoring, backup/restore, disaster recovery, and authorized deployment |

## Acceptance evidence

For each requirement, the implementation team must attach:
- Relevant commit(s) and source files.
- Automated test names/results.
- Migration/schema verification evidence, where applicable.
- Cross-tenant test evidence for tenant-owned behavior.
- Product-owner approval for product/permission decisions.
- Release approval for deployment-related requirements.

## Current release decision

The multi-tenant implementation is **not production-ready**. GitHub Actions run 681 passed 139 automated tests and the disposable PostgreSQL 16 integration job, including class creation and student admission API workflows across two schools. It applied eight staged migrations to a representative populated legacy fixture, verified 43 forced-RLS tenant tables, 44 composite tenant foreign keys, four association primary keys, global identity/membership RLS, two-school read/insert isolation, pooled-context reset, tenant-aware subscription expiry, and actual Express school/platform authentication with membership revocation.

This is meaningful database and API integration evidence, but it is not an exhaustive migration rehearsal against a full production copy or a complete academic browser workflow. No existing Neon database was accessed and no staging or production migration/deployment occurred.

The principal release blockers are:
1. Exhaustive tenant route/service/export/background-worker audit, including deletes, rollback and less common academic paths.
2. Browser end-to-end testing for multiple schools, multiple roles, and complete academic workflows.
3. Document Designer asset storage, full PDF generation, and generated-document history.
4. AI report-card comment workflow and AI provider/privacy decisions.
5. Payment-provider verification, scheduled expiry deployment, automated renewal and notifications.
6. Production monitoring, secrets, backups, restore/disaster-recovery rehearsal, and authorized Cloudflare/Vercel deployment.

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


## Selected academic API E2E evidence — 8 December 2026

GitHub Actions run 681 passed. The disposable PostgreSQL 16 integration job used the actual Express app and restricted non-BYPASSRLS role to verify tenant-scoped class list/create and student admission creation with a school-specific prefix. School B could not read School A's class or student records. Full academic workflows remain unverified.


## AI report-comment API milestone — 8 December 2026

- Added the authenticated `/api/ai` route group on the `testing` branch.
- School administrators can opt in/out; enabling requires explicit acceptance of the Gemini Free-tier data-use notice.
- AI calls require the active `ai_assistant` subscription and server-side AI configuration.
- Teachers must have access to the class. The backend assembles academic summaries from the selected student's recorded results and sends no student ID, name, admission number, guardian data, or full record to Gemini.
- Added saved drafts, editing, regeneration, explicit approval, discard, and usage-event logging. Approval records are not yet written into official report-card fields.
- Added a serialized per-school monthly allowance; it does not replace global Gemini project quota management.
- Unit/API tests are added. Backend GitHub Actions run 782 passed 157 tests and disposable PostgreSQL 16 migration/RLS integration.
- No key, live provider call, migration execution, production database change, merge, or deployment.


## AI report-card approval integration — 8 December 2026

- Teacher approval now writes the exact approved final comment into `report_head_teacher_comments` in the same transaction as the AI approval record and draft status update.
- The report builder loads the saved comment for the matching school, student, class, academic year and term; it overrides the deterministic Head Teacher comment only when a saved comment exists.
- Backend GitHub Actions run 754 passed syntax validation, all 155 unit/API tests, and disposable PostgreSQL 16 tenant migration/RLS integration.
- The AI migration remains staged for deployment approval; no production or existing school database was modified.
- Frontend AI opt-in and teacher controls are in progress on `My-school-frontend:testing-environment`.


## AI frontend controls — 8 December 2026

- Implemented school administrator privacy acknowledgement and AI enable/disable controls on `My-school-frontend:testing-environment`.
- Added teacher-facing per-student AI draft generation, saved-draft reopening, editing, saving, regeneration, approval/publication, and discard.
- After approval, the frontend invalidates its cached report PDF so the newly published Head Teacher comment can be previewed.
- Frontend GitHub Actions run 31 passed JavaScript syntax validation. This is not browser E2E and does not prove the UI is connected to a deployed backend.
- The frontend testing API URL has not been changed. The backend branch, AI migration, and server-side Gemini key still require controlled deployment/configuration before live use.


## Shared Gemini quota enforcement — 8 December 2026

- Added a global quota bucket table protected by forced RLS and a dedicated `app.ai_quota_context` transaction flag.
- AI requests reserve minute and daily request capacity atomically across all school tenants and application instances before provider invocation.
- Default Nextech safety caps are 10 requests/minute and 100/day, configurable through server environment variables. These are platform controls and must be tuned to the actual Google project quota.
- A blocked request returns HTTP 429 and does not call Gemini.
- GitHub Actions run 782 passed all 157 unit/API tests and disposable PostgreSQL migration/RLS integration, including proof that the quota context does not expose other tenant records.
- The new migration remains staged and has not been applied to a live school database.


## AI API disposable PostgreSQL end-to-end validation — 8 December 2026

- Extended the disposable PostgreSQL integration harness to exercise the real `/api/ai` router using the restricted application database role and an injected fake provider.
- Verified active SaaS feature entitlement, school opt-in, tenant-scoped academic result assembly, and de-identified provider prompts.
- Verified draft persistence, approval transaction, and write-through to `report_head_teacher_comments`.
- Verified shared minute/day quota reservations and usage-event completion.
- Verified a school-A request cannot resolve a school-B student and is rejected before provider invocation.
- Backend GitHub Actions run 806 passed JavaScript syntax validation, all 157 unit/API tests, and the disposable PostgreSQL 16 integration.
- No real Gemini API request or existing school database migration was performed.
