> **Reconciliation update — 15 December 2026**
>
> This file is the historical Phase 0 audit performed against the pre-merge baseline on 14 December 2026. Its original inventory and findings below must be read as a dated snapshot, not as a description of the current backend `main`. Backend PR #27 (audit) merged at `bc91da9387dd1e13c8dac666e38314024872d509`; backend PR #28 (three-tier billing foundation) merged at `3047e67022f6db7a046a53b1d93b6ec2f82fda91`. The three-tier billing model is now the active backend MVP direction; the optional per-feature catalogue/order flow is legacy and retained for historical records. The feature matrix below was not fully re-audited after the merge, so its non-billing statuses remain findings from the original audit and require implementation/E2E verification.
>
> **Frontend correction:** the frontend repository's root `main` entry point is still the vanilla HTML/CSS/JavaScript application. A React 18 + Vite + Tailwind migration workspace exists under `react-app/`, but it is staged separately and is not the root production entry point. The three-tier subscriptions UI PR #28 is now merged into frontend `main`. The root frontend remains vanilla HTML/CSS/JavaScript; `react-app/` is a separate React migration workspace. Render static site `Nextech Testing React` tracks frontend `main`, publishes `react-app/dist`, and has a successful live deploy for commit `1b325e20bf36b6477013664be2d866f887da983a`. It is the active testing host; production cutover remains unconfirmed.
>
> **Release state:** the backend merge did not apply the staged SQL migration to production Neon and did not deploy the Cloudflare Worker. The frontend subscription UI is merged and deployed to the Render testing service; production cutover is not confirmed. See `docs/NEXTECH_SMS_DOCUMENTATION_RECONCILIATION.md` for the current verified state and remaining release gates.

---

# NEXTECH SMS MVP Audit

**Audit date:** 14 December 2026  
**Status:** PHASE 0 — BASELINE AUDIT IN PROGRESS; FEATURE IMPLEMENTATION NOT AUTHORIZED BY THIS AUDIT  
**Scope:** Cross-repository static source and deployment inventory for the React frontend and Express/PostgreSQL backend.  
**Audit branch:** `feat/mvp-audit` in `Umar-dahiru/My-School-Backend`.

## 1. Executive summary

The current product is not yet the three-tier per-student MVP described in the Master Autonomous Agent Prompt. It is a substantial multi-tenant school-management application with a separate Platform Admin control plane, a ten-entry optional-feature catalogue, per-term feature orders/subscriptions, parent account onboarding foundations, exam-paper workflows, email/SMS announcements, report generation, and document-template/AI foundations.

The prompt's billing model is **not present** in the current backend main branch:
- No `tiers` table or `price_per_student` / `minimum_invoice` model was found in the reviewed schema/migration tree.
- No `school_subscriptions` or `school_modules` table/model was found in the current backend main branch.
- The implemented billing model uses `saas_features`, `school_feature_orders`, `school_feature_order_items`, `school_feature_subscriptions`, and order-event history.
- The live Neon catalogue previously checked contains ten optional feature rows, all inactive and priced at ₦0.00. This is a configurable optional-module catalogue, not a three-tier subscription catalogue.
- No current `fee_categories` / `student_fee_status` model was found.

**No source code, database records, migration, secret, environment setting, or deployment was changed during this audit.** This document is the first Phase 0 artifact. It does not certify production readiness.

## 2. Repositories and deployment baseline

| Component | Audited ref / state | Notes |
|---|---|---|
| Frontend | `Umar-dahiru/My-school-frontend` — `main` at `79f224adb12c575e6dde08d927aae728a6f8eb2d` | React 18, Vite, Tailwind, React Router. |
| Backend | `Umar-dahiru/My-School-Backend` — `main` at `db00a58bfeba1b679365993fbfeb30843394e027` | Express 5, PostgreSQL, JWT, Zod, bcryptjs. |
| Testing frontend | Render `Nextech Testing React`, branch `main` | Previously verified deployed commit matches frontend main. |
| Production frontend | Vercel project `nextechsms` | Previously observed production commit `3653035784cbfcb7640f0421f428237e591ec9a7`, behind frontend main. Production deployment must be rechecked before release. |
| Backend deployment | Cloudflare Worker `nextech-sms-api` | Worker and Hyperdrive binding exist. Last inspected deployment metadata predates backend main merge `db00a58`; deployed source SHA has not been proven to match main. |
| Database | Neon project `Nextech SMS Cloudflare`, database `nextech_sms` | Existing school and platform-admin records exist. No migration was run as part of this audit. |

The React app uses the shared `js/config.js` API base URL and the backend exposes its API under `/api`. Platform Admin frontend calls are aligned with the `/api/auth` and `/api/platform` route mounts in source. Source-level alignment does not prove that each live request succeeds.

### Repository inventory

Frontend route/page inventory includes school dashboard, students, teachers, classes, subjects, attendance, assessments, exam papers, result review, reports, promotions, announcements, school settings, SMS, administrators, account recovery, school registration, subscriptions, Platform Admin login/dashboard/operations, and parent signup/login/verification/link/dashboard/chat pages.

Backend route inventory includes authentication, parent authentication/linking, public school applications/features/branding, Platform Admin, students, teachers, administrators, classes, subjects, assignments, assessments, attendance, examinations, reports/results, messaging, SMS, school feature billing, document templates, and AI.

The backend has an automated Node test suite and a disposable PostgreSQL tenant-migration integration harness. Prior repository documentation records successful CI unit/API tests and representative PostgreSQL 16 RLS/two-school tests. Those results are useful evidence, but do not replace current end-to-end browser testing or an exhaustive review of every production query and write path.

## 3. Feature status legend

- **EXISTS-COMPLETE** — source evidence supports the specified scope; production end-to-end proof is still required unless explicitly stated.
- **EXISTS-NEEDS-IMPROVEMENT** — implementation exists, but the prompt's acceptance criteria, integration, security, UX, or test coverage is incomplete.
- **NOT-YET-BUILT** — no matching implementation was found in the reviewed current-main inventory.
- **CANCELLED** — explicitly prohibited by the prompt and must be removed or disabled in Phase 2.
- **COMING-SOON REQUIRED** — Tier 3 capability must be unavailable and its API must return HTTP 402 with a consistent "Coming soon" response. Existing partial code does not satisfy this gate.

## 4. Tier 1 — School Records & Results (₦200/student/term)

| # | Feature | Status | Evidence and gaps |
|---:|---|---|---|
| 1 | Admin dashboard with stats/charts | EXISTS-NEEDS-IMPROVEMENT | Admin dashboard and dashboard/overview APIs exist. Verify all requested charts, counts, date ranges, and role-specific visibility with live school data. |
| 2 | Student management (CRUD; optional DOB, middle name, state of origin) | EXISTS-NEEDS-IMPROVEMENT | Student CRUD, imports, class history and elective selection exist. Audit optional profile fields, server validation, import row-level isolation, and browser workflows against the exact field specification. |
| 3 | Staff management (invites, multi-role, optional qualifications, editable by staff/admin) | EXISTS-NEEDS-IMPROVEMENT | Teacher and administrator management exist; qualifications are optional in teacher profile. Current membership schema stores one role per school membership, and teacher creation can use a configured/default initial password. A single-use expiring invite flow and true simultaneous role grants were not found. |
| 4 | Teacher class/subject assignment | EXISTS-NEEDS-IMPROVEMENT | Assignment APIs and teacher assignment UI exist with school-scoped predicates. Complete teacher-only assigned class/subject authorization tests are still required across every score/read/write endpoint. |
| 5 | Subjects library | EXISTS-COMPLETE | Subjects page and tenant-scoped subject APIs provide the expected catalogue CRUD foundation. Add explicit cross-tenant and role tests to the MVP acceptance suite. |
| 6 | Sections/classes and per-section Enable Electives toggle | EXISTS-NEEDS-IMPROVEMENT | Class/section management and elective configuration exist. Current UI indicates elective enablement can be constrained by school/level settings; verify that the exact toggle is per section/class as required. |
| 7 | Elective rules per class, General/Elective and pick-N rule | EXISTS-NEEDS-IMPROVEMENT | General/elective subject classification and student elective selection exist. A class-level "pick N" constraint was not confirmed in the reviewed UI/API. |
| 8 | Student enrollment with conditional elective picker | EXISTS-NEEDS-IMPROVEMENT | Student admission UI loads class electives and exposes an elective selection field. Confirm conditional visibility only for classes with enabled electives and validate pick-N server-side. |
| 9 | Attendance tracking | EXISTS-NEEDS-IMPROVEMENT | Daily and term attendance pages/APIs exist, including attendance edits. Tier 1 access must not depend on a paid optional-module subscription; cross-tenant, teacher-assignment, and approval workflows need full E2E tests. |
| 10 | Score entry by teachers for assigned subjects only | EXISTS-NEEDS-IMPROVEMENT | Assessment sheets, drafts, score writes, review and correction history exist. Verify every teacher read/write path enforces assignment to the requested class and subject; no broad E2E proof yet. |
| 11 | Results review and approval before publishing | EXISTS-NEEDS-IMPROVEMENT | Results review and submission/review APIs exist. Verify state transitions, role matrix, locking, correction history, and prevention of unapproved publication. |
| 12 | Result sheets: Classic, Modern, Minimal only; no customization | EXISTS-NEEDS-IMPROVEMENT | Report-card rendering exists, but report settings currently allow school-controlled visible sections, additional fields, fees, signatures, and custom affective/psychomotor traits. This exceeds the fixed-template Tier 1/2 scope. |
| 13 | Broadsheets (A4 landscape) | EXISTS-NEEDS-IMPROVEMENT | Report generation and cumulative broadsheet output exist. Confirm a dedicated broadsheet print/PDF layout uses A4 landscape; current UI also offers CSV output. |
| 14 | Cumulative result sheets | EXISTS-COMPLETE | Cumulative class broadsheet API and frontend output across three terms exist. Validate incomplete/unapproved-score handling and printable output. |
| 15 | Affective/psychomotor domain, default traits only | EXISTS-NEEDS-IMPROVEMENT | Report settings and report pages support both domains, but schools can edit trait lists. Tier 1/2 must use fixed default traits; custom traits move to Tier 3. |
| 16 | Report card print/download | EXISTS-COMPLETE | Report preview/print/download and backend PDF/report generation exist. Validate browser print output and tenant-scoped logo/branding on each school. |
| 17 | Subscription and billing (trial, tier picker, payment proof, history) | EXISTS-NEEDS-IMPROVEMENT | Existing per-term optional-feature orders, payment reference/evidence URL, manual review, snapshots and activation exist. Three-tier per-student quote/payment/history does not exist. |
| 18 | Grace period and ended states | NOT-YET-BUILT | No three-tier school subscription state machine with trial, grace/read-only, and ended/restricted states was found. Feature subscription expiry is not an equivalent school-wide subscription lifecycle. |

## 5. Tier 2 — Communication & Teacher Tools (₦400/student/term)

| # | Feature | Status | Evidence and gaps |
|---:|---|---|---|
| 1 | Parent portal account + OTP verification | EXISTS-NEEDS-IMPROVEMENT | Parent signup, email OTP verification, login and recovery APIs/pages exist. Current OTP expiry is 15 minutes and attempt cap is 10, rather than the prompt's 10 minutes / 3 attempts; phone OTP is not implemented. |
| 2 | Parent links school by school search + admission number; pending request | EXISTS-NEEDS-IMPROVEMENT | Parent can request a link by school code + admission number and school approval is supported. Prompt asks school-name search; current matching also verifies guardian contact. |
| 3 | Unified parent dashboard with All Schools switcher | EXISTS-NEEDS-IMPROVEMENT | Dashboard UI has an All Schools switcher, but its profile, children, schools and notifications are imported from static `parentMockData.js`, not hydrated from authenticated APIs. |
| 4 | Unified notifications (fees/notices/events per school) | EXISTS-NEEDS-IMPROVEMENT | Notification presentation exists but uses static mock data. No verified parent-scoped live notification feed/read state was found. |
| 5 | Parent ↔ School Admin chat | EXISTS-NEEDS-IMPROVEMENT | Chat UI exists, but it initializes from mock messages. The parent API service has no `sendMessage` method even though the page calls it; no persistent chat backend route was found in the route inventory. |
| 6 | Parent ↔ Teacher chat | NOT-YET-BUILT | No parent-teacher conversation workflow or role-specific messaging implementation was found. |
| 7 | Parent view child's results/performance | NOT-YET-BUILT | No verified parent-scoped report/result API or live results UI was found. Parent dashboard child information is mock-driven. |
| 8 | Parent view fee status per category | NOT-YET-BUILT | No fee-category/status model or parent fee-status endpoint was found. |
| 9 | Exam Questions: teacher paper + MCQ/theory, not CBT | EXISTS-NEEDS-IMPROVEMENT | Exam-paper authoring, question types, submission and review UI/API exist. Verify exact MCQ/theory constraints; no randomization/CBT should be introduced. |
| 10 | Admin reviews, prints/downloads paper | EXISTS-NEEDS-IMPROVEMENT | Admin review and paper print/export/ZIP functionality exists. Complete permission and browser verification. |
| 11 | Reusable question bank per subject/class | NOT-YET-BUILT | No separate reusable question-bank entity/API was found in the reviewed route/schema inventory. |
| 12 | Multi-tenant email broadcasts with one sending domain | EXISTS-NEEDS-IMPROVEMENT | Announcement email delivery and tenant-aware queueing exist. Verify one fixed sending identity/domain, school-specific quotas, recipient isolation, bounce handling and delivery status. |
| 13 | Fee categories; per-student Paid/Owe only | NOT-YET-BUILT | No `fee_categories` or `student_fee_status` schema/API/UI was found. Existing report-card fee amounts are not the requested fee-status tracker. |
| 14 | Email message templates | NOT-YET-BUILT | No school-managed reusable email-template CRUD was found. |
| 15 | Chat history persistence | NOT-YET-BUILT | Parent chat UI is mock-driven and no persistent conversation/message route was found. |

## 6. Tier 3 — Automation & Customization (₦600/student/term; unavailable at MVP)

All Tier 3 features must be displayed as **Coming soon**, unselectable, and return HTTP 402 from their API surface. Existing implementation does not waive this requirement.

| # | Feature | Status | Evidence and required action |
|---:|---|---|---|
| 1 | Online fee payment gateway | NOT-YET-BUILT — COMING-SOON REQUIRED | No online fee gateway was found. Ensure no accidental payment endpoint is exposed; future endpoint contract returns 402. |
| 2 | Fee structures, partial payments, receipts | NOT-YET-BUILT — COMING-SOON REQUIRED | No fee-ledger/receipt implementation matching this scope was found. |
| 3 | Automatic fee reminders | NOT-YET-BUILT — COMING-SOON REQUIRED | No fee reminder scheduler/trigger workflow was found. |
| 4 | Result Sheet Designer/custom logo/grading | EXISTS-NEEDS-IMPROVEMENT — COMING-SOON REQUIRED | Tenant-scoped document-template designer APIs and schema validation exist. They must be unavailable in MVP and return 402; existing report-settings customization also needs removal from Tier 1/2. |
| 5 | Advanced affective/psychomotor custom traits | EXISTS-NEEDS-IMPROVEMENT — COMING-SOON REQUIRED | Custom trait configuration exists today. It must be hidden and gated; Tier 1/2 retain fixed default traits. |
| 6 | Email delivery logs and analytics | EXISTS-NEEDS-IMPROVEMENT — COMING-SOON REQUIRED | Email delivery records/status counters exist in the messaging implementation. Separate analytics/log UI and consistent 402 feature gate are not verified. |
| 7 | AI assistant chat | EXISTS-NEEDS-IMPROVEMENT — COMING-SOON REQUIRED | Backend AI comment APIs and quota/entitlement foundations exist; frontend MVP chat UI is not verified. Current feature gate returns 403 for inactive subscription, not the required 402 "Coming soon". |
| 8 | Class/student performance analytics | EXISTS-NEEDS-IMPROVEMENT — COMING-SOON REQUIRED | School analytics/report API foundations exist and are feature-gated. Must be unavailable in MVP with consistent 402 response. |
| 9 | Automated notification triggers | NOT-YET-BUILT — COMING-SOON REQUIRED | No general event-trigger automation system was found. Existing billing expiry command is not this feature. |

## 7. Explicit cancellations

| Prohibited capability | Current finding | Required Phase 2 treatment |
|---|---|---|
| Public school profile / SEO pages / public directory | Public school applications, feature catalogue and branding lookup routes exist. A public school directory/SEO profile page was not confirmed in the reviewed React routes. Branding is also used for app login/report identity and must not be removed blindly. | Remove directory/profile/SEO surfaces if present; retain only narrowly scoped public registration and school-branding lookup required by the app. |
| Global Post / platform-admin broadcast to school dashboards | No separate global-post product surface was confirmed in the reviewed routes/pages. | Search complete repository and remove any platform-wide post/broadcast functionality without removing school-local announcements. |
| SMS endpoints, UI, billing references | Active `/api/sms` routes, SMS page, SMS provider integration, announcement SMS channel, SMS feature key/catalogue row and SMS queue/job logic exist. | Remove from active product flow, frontend, backend mounts, jobs/configuration, feature registry/catalogue and docs. Preserve historical delivery/audit records; do not delete production history. |
| Result sheet customization from Tier 1/2 | Current report settings expose section toggles, custom fields, custom trait lists, fees, signatures and grading settings. | Restrict Tier 1/2 to Classic, Modern and Minimal built-in templates; move custom designer/traits/grading to Tier 3 Coming soon. Preserve existing saved settings for rollback/history but stop exposing them to MVP users. |
| Online fee payment in MVP | No online fee gateway found in current source inventory. | Keep unavailable; future endpoints must return 402 Coming soon. |

## 8. Billing architecture audit

### Existing implementation

The current active model is optional per-feature billing:
- `saas_features`: stable feature key, name, description, per-term price, currency, active flag.
- `school_feature_orders`: school/year/term/revision/status, calculated total, amount paid, payment reference/evidence URL, reviewer and timestamps.
- `school_feature_order_items`: immutable feature name/key/price snapshots.
- `school_feature_subscriptions`: school-specific feature entitlement with term, status, start and expiry.
- `school_feature_order_events`: audit history for order/payment/approval/rejection/expiry.

The catalogue seed migration `20261218_nextech_core_feature_catalog.sql` inserts ten optional features at ₦0.00 and inactive. The current subscription UI only displays active catalogue rows. The backend feature registry maps ten feature keys; selected route groups use `requireFeature()` or `hasActiveFeature()`, returning HTTP 403 when an optional feature is not active.

The current design has no school-wide trial/grace/ended state machine, per-student tier quote, minimum invoice, billing student-count snapshot, or tier-based entitlements.

### Target model required by the prompt

Additive conversion required:
- Add `tiers` with tier_1 / tier_2 / tier_3 prices and minimum invoices stored in kobo.
- Add `tier_id` and `student_count_at_billing` to school subscription/payment records (or introduce clearly named equivalent records if legacy schema differs).
- Build quote calculation from server-side enrolled-student count, never client-supplied amount/count.
- Use a billing-period student-count snapshot; no mid-term proration.
- Add 14-day trial with Tier 2 access; define trial start/end and transitions to active/grace/ended.
- Add payment proof upload and server-side quote/amount reconciliation.
- Keep Tier 3 unavailable.
- Remove optional-module selection from the active billing UI while preserving historical order/subscription records.
- Introduce fee categories and per-student Paid/Owe status separately under Tier 2.
- Keep all existing records, IDs, evidence references, audit events and subscription history. No destructive conversion or drop is permitted.

### Financial/data-preservation risks

1. Existing optional feature orders/subscriptions are real history. Do not delete or rewrite them to mimic tiers.
2. Current production catalogue is inactive and zero-priced. Do not activate or set prices until the tier conversion and entitlement mapping is tested.
3. Existing module gates currently protect student management, teacher management, staff management, attendance, exam papers, analytics, SMS, email, document designer and AI. Tier 1 features must be moved to Tier 1 entitlements without leaving existing schools locked out.
4. Existing school count and student count must be queried under correct tenant/platform context and reconciled before first tier invoice.
5. Production migration/backfill must be rehearsed on a populated copy before approval.

## 9. Security and architecture findings

### Positive existing controls

- School login uses school code + email + password and issues membership-bound JWTs.
- Middleware revalidates active user, school and membership; tenant ID is read from verified JWT membership claims.
- Database helpers establish transaction-local tenant context; documentation records forced RLS and representative two-school PostgreSQL integration tests.
- Platform Admin uses a separate token kind and revalidates active platform-admin membership.
- Password hashes use bcrypt; reset tokens are hashed, expiring and single-use.
- Zod is used for input validation across reviewed API modules.
- Many school-owned route queries include explicit `school_id` predicates and the schema uses composite tenant relationships.
- Helmet, CORS allow-listing, JSON body limits, parameterized SQL and Express error middleware are present.

### Gaps against mandatory Section 8 / Decision Defaults

| Requirement | Current evidence | Required work |
|---|---|---|
| 15-minute access + 7-day refresh | Backend config defaults JWT expiry to `8h`; separate refresh-token flow was not found. | Implement short-lived access and rotating/revocable refresh sessions without invalidating existing users unexpectedly. |
| Login 5/min/IP | School login limiter is 20 per 15 minutes. | Align with 5/min/IP and test proxy/IP behaviour. |
| OTP 10 min / max 3 attempts | Parent OTP uses 15 minutes and up to 10 attempts; email-only. | Change to 10 minutes / 3 attempts; add phone OTP only if a verified provider path is approved. |
| Password minimum 8 + common-password blocklist | Several flows require 12 characters, school profile password update accepts 8; no common-password blocklist found. | Standardize policy and add blocklist safely. |
| Invite expiry 24–48h, single use | A true staff invitation workflow was not found. | Add hashed single-use invite tokens with 24–48h expiry. |
| Staff multiple simultaneous roles | `school_memberships.role` is a single enum-like text field with one row per school/user. | Add role grants/association table additively; preserve existing membership role as primary/legacy mapping. |
| Staff exactly one school | Existing global user model allows one identity to have memberships in multiple schools. | Reconcile this prompt rule with existing account model. Do not delete memberships or split identities without an explicit preservation/migration design. |
| Tenant identity from JWT only | School middleware uses `payload.schoolId` and membership ID. | Continue auditing every route, background worker, upload, export and async callback. |
| Cross-tenant reads 403/404 | RLS/two-school evidence exists for representative tables and APIs; repository docs explicitly say exhaustive route/delete/rollback review remains open. | Build route-level cross-tenant tests for every Tier 1/2 endpoint. |
| Subscription states / tier gate | Current optional-feature gates return 403; school-wide trial/grace/ended middleware absent. | Centralize tier + state policy and add positive/negative tests. |
| Upload validation and isolated storage | Attachment utilities and validation exist; file storage and all upload paths require deeper review. | Confirm MIME+extension, UUID names, private object storage, safe disposition/cache, malware/size limits and tenant-scoped access. |
| Audit sensitive actions | Platform and school activity/audit helpers exist. | Confirm all payment, role, result approval, parent-link and tier actions record actor/tenant/time. |
| Production error hygiene | Helmet and error middleware exist. | Inspect production error serialization/logging; ensure no stack/schema/secret exposure. |

### Parent portal integration defects found

- Parent dashboard reads children, schools and notifications from static `parentMockData.js`, not live API data.
- Parent chat initializes from static messages; its page calls `parentApi.sendMessage()`, but that method is absent from `parentApi.js`.
- No persistent chat backend route or message schema was found in the reviewed route/schema inventory.
- Parent signup/login/link APIs exist; parent link requests use school code rather than school-name search.
- The school-side parent-link review API is separate and tenant-scoped.

These defects mean the parent portal must not be reported as end-to-end complete.

## 10. Test and verification baseline

Backend test inventory includes tests for feature billing, feature access, feature keys, optional module entitlements, platform admin membership, database readiness, parent/tenant-related foundations, tenant migrations, RLS, report rendering, and other route helpers.

Repository documentation records prior CI runs with successful unit/API tests and disposable PostgreSQL 16 migration/RLS integration. It also explicitly records remaining gaps: exhaustive route coverage, delete/cascade/rollback validation, production DB role rehearsal, full academic/browser workflows, provider delivery, and deployment/restore readiness.

Frontend React package currently defines only `dev`, `build`, and `preview` scripts; no dedicated React unit/E2E test script is present in the package manifest.

Before Phase 1, add a reproducible frontend test harness and an acceptance matrix covering each Tier 1/2 workflow, cross-tenant denial, tier denial, and subscription-state denial.

## 11. Required phase order and release gates

1. **Complete Phase 0 audit** — finish source/SQL/query/upload review; add any missing feature evidence and confirm audit coverage. Do not change feature code before the audit is accepted and committed.
2. **Phase 1 billing foundation** — additive schema and compatibility mapping; tier and subscription state middleware; tests against disposable populated PostgreSQL fixtures.
3. **Phase 2 cancellations** — remove SMS and prohibited surfaces only after route dependency mapping; preserve historical records and school-local announcements.
4. **Phase 3 Tier 1** — complete core academic workflows, fixed report templates, staff invites/roles, elective rules, billing/trial states.
5. **Phase 4 Tier 2** — live parent portal, persistent chat, parent result/fee views, exam question bank, email templates, fee-category status.
6. **Phase 5 Tier 3 presentation** — Coming soon UI and HTTP 402 gates for all nine capabilities.
7. **Phase 6 security** — route-by-route tenant, role, tier, state, input, upload, audit and error review; update `SECURITY.md`.
8. **Phase 7 final verification** — run backend, frontend, cross-tenant, browser, billing, migration, backup/restore and production smoke tests. Production release only after verified preview and explicit deployment safety checks.

## 12. Immediate blockers / decisions to resolve in implementation

No irreversible migration or production write is justified by the audit alone. The following require design/test work, not an immediate production blocker:
- Preserve global identity/multi-school memberships while reconciling the new "staff belongs to exactly one school" requirement.
- Map current optional feature entitlements to Tier 1/2 without accidentally revoking access for existing schools.
- Determine the exact source of the stated legacy "4-module model"; the current main branch contains a ten-feature optional catalogue and no `school_modules` / `school_subscriptions` model in the reviewed tree.
- Reconcile existing report-card fees/fields/custom traits with the new separate Tier 2 fee-status and Tier 3 customization scope.

## 13. Audit limitations

This is a source inventory and targeted static review, not a certification that every file, SQL statement, endpoint, background job, storage path, or deployed runtime has been exhaustively tested. Some feature classifications are based on page/route/schema presence and the existing requirements/tenant audit documents. Items marked complete still require the final acceptance tests and production smoke tests specified above.

**Audit conclusion:** The current application is a strong multi-tenant foundation, but it is not the requested three-tier MVP. The first major workstream is an additive billing/state conversion and entitlement remapping. Parent portal, staff roles/invites, fixed report templates, fee status, persistent chat, question bank, cancellations and security policy alignment are substantial MVP gaps.


## 14. Audit sequencing deviation and follow-up review — 14 December 2026

The required phase order was not fully observed. The baseline audit pull request (#27) was opened as a draft at 18:13 UTC, and the three-tier backend implementation pull request (#28) was opened at 18:18 UTC, before the audit had been reviewed, accepted or merged. The frontend implementation pull request (#28 in the frontend repository) followed later. This is a process deviation from step 1 above and must remain visible in release tracking; it is not evidence that the audit was accepted.

The implementation branches have since been reviewed selectively. They are still draft and unmerged. The review identified the following release-blocking checks:
- The production billing quote's student-count rule must be validated against the intended historical term-start population. Current active-status plus admission-date logic cannot reliably reconstruct students who were active at term start but later became inactive, and legacy rows with no admission date are treated as pre-term enrolments.
- The global school middleware and its ordering must be tested through the real Express application, including public, auth, Platform Admin, parent, and billing routes. Unit tests of the isolated subscription middleware do not prove the mounted application behaves correctly.
- Tier/state enforcement must be verified for every school-owned API, including route-level feature-gate use and parent endpoints mounted before the global school middleware.
- The new additive migration requires exact production-schema/role/RLS rehearsal and populated legacy-data testing. Its filename is dated 2026-12-19, later than the audit date; correct the migration naming convention before release without changing migration contents blindly.
- The parent portal still has source-audited mock-data and persistent-chat gaps recorded above; subscription gates do not make those workflows complete.
- Frontend build/syntax CI is green, but there is no browser E2E proof for quote calculation, tier gating, parent access, or Platform Admin price changes.

No production migration, production database write, Cloudflare deployment, or Vercel production deployment has been performed. Both implementation PRs remain draft. Do not merge either implementation PR until the audit is accepted, the findings above are resolved or explicitly dispositioned, and the full release gates are satisfied.


## 15. Follow-up verification — 14 December 2026

The backend implementation branch subsequently corrected two defects identified during the targeted review:
- Parent school-link visibility now delegates to the shared subscription-state resolver. An active subscription whose term has expired but whose grace deadline remains in the future continues to expose existing parent links read-only; ended grace and Tier 1 remain excluded. The resolver also now preserves the actual tier level during trial state.
- The legacy announcement resend endpoint now returns HTTP 410 for stored SMS requests before checking email entitlements or invoking queue/provider operations. New mixed-channel announcements also reject retired SMS before evaluating email access.

Regression tests for these changes passed in backend CI run `49393063328`; all three jobs passed: database-independent JavaScript/API tests (187 tests), disposable PostgreSQL migration/RLS integration, and Cloudflare Worker bundle validation. No deployment or production database change occurred.

These corrections close the targeted parent-grace and retired-SMS defects only. They do not close the broader audit findings: historical term-start student counts, mounted-app authorization coverage, production-schema/role/RLS rehearsal, parent chat and mock-data gaps, payment-proof storage/workflow, browser E2E, backup/restore, or audit acceptance. The migration filename remains future-dated (`2026-12-19`) relative to this audit and must be corrected through a reviewed branch change before release.
