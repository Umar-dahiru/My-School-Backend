# Nextech SMS Security Checklist

**Status: IN PROGRESS — not a security certification.**

The checklist applies to every Tier 1 and Tier 2 feature and every changed endpoint. Mark an item complete only with source review and an automated test or runtime evidence.

## Global controls
- [ ] Tenant ID comes only from the authenticated school membership/JWT.
- [ ] Every school-owned query is tenant-scoped and protected by forced RLS where applicable.
- [ ] Cross-tenant reads return 403/404; cross-tenant writes are rejected.
- [ ] Authentication is required on private endpoints.
- [ ] Role authorization is checked server-side; users cannot grant themselves roles.
- [ ] Tier authorization is checked server-side.
- [ ] Trial/active/grace/ended state is enforced consistently; grace is read-only.
- [ ] Inputs are schema-validated; SQL is parameterized.
- [ ] User-generated content is safely escaped/sanitized.
- [ ] Uploads validate MIME type, extension, size and content; use UUID object keys and private storage.
- [ ] Login, OTP and invitation routes are rate-limited.
- [ ] Sensitive actions record tenant, actor, action and timestamp.
- [ ] Responses omit passwords, tokens, secrets and unnecessary internal identifiers.
- [ ] Production errors do not expose stack traces, schema, SQL, or secrets.

## Phase 1 — three-tier billing
- [x] Tier prices and minimum invoices are read from the database, not hardcoded in route logic.
- [x] Quote student count is calculated server-side for the authenticated school.
- [x] Quote snapshots price, minimum, count, period and total in integer kobo.
- [x] Client-supplied school ID, student count and amount are rejected/ignored.
- [x] Tier 3 cannot be selected or activated.
- [ ] Payment proof is stored privately and authorized by school/Platform Admin context.
- [x] Platform Admin price changes are audited.
- [x] Existing feature-order/subscription history remains intact.
- [x] Tier/state middleware has happy-path, cross-tenant and denial tests.

Evidence for the checked Phase 1 controls: backend CI run 49377376351 passed the JavaScript/API, disposable PostgreSQL migration/RLS and Cloudflare Worker dry-run jobs. The disposable PostgreSQL test verifies that a restricted non-BYPASSRLS application role can read public tier prices without tenant/platform context while tier writes remain platform-only; legacy billing routes are denied without database access.

## Feature-level checklist
A feature's checklist remains pending until its row is explicitly recorded in the feature audit/test evidence:
- [ ] Tier 1 dashboard and records
- [ ] Tier 1 staff, classes, subjects and assignments
- [ ] Tier 1 attendance, assessment and result approval
- [ ] Tier 1 fixed report templates and print/download
- [ ] Tier 1 billing and subscription states
- [ ] Tier 2 parent account, school links and parent data access
- [ ] Tier 2 notifications and persistent parent/admin/teacher chat
- [ ] Tier 2 exam questions and question bank
- [ ] Tier 2 email broadcast/templates
- [ ] Tier 2 fee categories and Paid/Owe status

## Known security-policy differences
- Current JWT expiry defaults to 8 hours; the target is 15-minute access plus 7-day refresh.
- Current school login limit is 20 attempts per 15 minutes; target is 5/minute/IP.
- Current parent OTP is 15 minutes / up to 10 attempts; target is 10 minutes / 3 attempts.
- Current membership schema stores one role per school membership; target supports multiple roles.
- Payment-proof private storage is not configured.

## 14 December 2026 follow-up controls
- Parent school-link visibility now uses the same subscription-state resolver as school APIs, including read-only grace after an active term expires. Regression tests cover grace, expired grace and Tier 1 trials.
- Legacy announcement resend rejects stored SMS requests with HTTP 410 before queue/provider work. New mixed-channel requests reject retired SMS before email entitlement evaluation.
- Tier 1 trials no longer inherit Tier 2 access through the trial-state resolver.
- Backend CI run `49393063328` passed all three jobs, including the JavaScript/API test suite and disposable PostgreSQL migration/RLS integration.


## 15 December 2026 — Enrollment billing controls (verified in CI)
- Added forced tenant RLS to enrollment baselines, append-only enrollment events and approved billing snapshots.
- Application roles receive SELECT/INSERT only on the history/snapshot tables; no application UPDATE/DELETE grants are issued.
- Student insert, status/admission-date update and deletion events are recorded by database triggers. The history table deliberately does not cascade-delete when a student record is removed.
- Platform Admin snapshot approval is guarded by the platform-admin route mount, requires a rationale and server-validated official-register attestation, matches the configured Report Settings term date, records the actor/time and writes a platform audit event. It is restricted to terms on or before the school's history baseline.
- Quote logic derives the school from authenticated tenant context, uses Africa/Lagos midnight as the term boundary, stores the enrollment source and snapshot ID, and fails closed if pre-baseline evidence is missing.
- Backend CI run `49460241139` passed 195 JavaScript/API tests, the disposable PostgreSQL migration/RLS integration and the Cloudflare Worker bundle validation. Frontend CI runs `49460115851`, `49460115894` and `49460115767` passed, including the React production build. This verifies the feature-branch implementation, not a production migration or deployment.


## 15 December 2026 — Mounted route authorization review (in progress)
- Static mount-order review confirms public health/authentication/registration routes precede school authorization; `/api/platform` is separately protected by `authenticate` plus `platformAdminOnly` before the general school API middleware; school APIs then require authentication, active school membership, subscription access and Tier 1 minimum access.
- Parent authentication routes are mounted under `/api/auth` before the school-membership middleware and perform explicit parent-token checks on parent-link operations. School-side parent-link review is separately mounted under `/api/parent-links` and applies `adminOnly` plus Tier 2 access.
- Billing routes are mounted behind school authentication and membership, while subscription middleware exempts `/api/billing/*`; the billing router itself requires school admin and derives school ID from authenticated tenant context.
- Found and corrected a parent-token boundary gap: generic `/api/auth/profile`, `/language` and `/change-password` handlers now reject Parent Portal identities before querying the school/platform `users` table. Regression tests added; CI verification pending.
- This is a static review plus focused guard test, not a completed mounted-app authorization test. The global checklist remains open until real Express mount-order, role/tier matrix, tenant-isolation and browser E2E coverage passes.
