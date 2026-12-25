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

## Phase 6 — Step 1 security audit: refresh-session implementation

The dev implementation now uses 15-minute signed access tokens and 7-day opaque refresh sessions for school members, platform administrators, and parents.

- Refresh tokens are generated from 32 random bytes; only SHA-256 hashes are stored.
- Refresh tokens rotate on use. Reuse of a rotated token revokes the complete session family.
- Refresh tokens are delivered only in an HttpOnly, Partitioned cookie scoped to `/api/auth`; deployed cookies use Secure and SameSite=None for the cross-origin frontend/API arrangement.
- Refresh requests require the `X-Nextech-Refresh: 1` header and are rate-limited.
- Logout, password changes, and password resets revoke refresh sessions.
- Refresh checks current account, school, and membership status before issuing a new access token.
- The refresh-session table has forced RLS. Platform authentication context manages sessions; school-member request context can revoke only that member's own sessions.
- Runtime database grants are explicit for `nextech_worker` and `nextech_api`. The Cloudflare Hyperdrive connection uses `nextech_worker`, which does not have BYPASSRLS.
- The migration is additive and included in the disposable PostgreSQL migration integration sequence.

Implementation is in progress on `dev`. Do not treat the feature as deployed or browser-verified until backend/frontend CI, Cloudflare deployment, and live refresh/logout/replay checks pass.

## Infrastructure review — legacy Render API services

On the Nextech Neon project, the Cloudflare Worker connection role `nextech_worker` was verified with `BYPASSRLS=false`. A separate role, `nextech_api`, has `BYPASSRLS=true`; its use by any legacy Render service could not be established because Render does not reveal `DATABASE_URL` values. Do not revoke that role's bypass attribute until all connection consumers are mapped, but treat any service using it as outside the tenant-RLS guarantee.

The current Nextech React dev site is configured to use the Cloudflare Worker API. Render service inventory also shows older API services still active, including `My-School-BackendI` on the GitHub `main` branch and legacy service(s) on `ibnu-abbas` / `smartschool-deployment`. The current React site's API configuration does not reference the `My-School-BackendI` URL. Render exposes the presence of `DATABASE_URL` but not its value, so the database project and database role used by those services could not be verified. Do not assume they share the Nextech database or that they are safe to disable. They were not modified during this audit. Confirm ownership and intended use before suspending or deleting any of them.

The `academic_coordinator` membership value exists in the schema, but its permission matrix is not yet defined. Class, student, dashboard, activity, assessment, result, and exam routes now fail closed for that role instead of inheriting broad administrator-style reads. Do not assign this role for operational use until its intended read/write scope is approved and implemented.

## Known security-policy differences
- JWT expiry still defaults to 8 hours; the target remains 15-minute access plus 7-day refresh. Refresh-token rotation and session revocation are not implemented.
- School and platform login are limited to 5 requests per client IP per minute.
- Parent email verification now expires after 10 minutes and permits at most 3 incorrect attempts.
- Parent login remains limited to 20 requests per client IP per 15 minutes.
- Current membership schema stores one role per school membership; the target supports multiple roles.
- Payment-proof private storage is not configured.
- Express rate-limit counters still use the default in-memory store. IP keys are now derived from Cloudflare's client-IP header in the Worker, but counters are not globally coordinated across Worker isolates; distributed enforcement remains unverified.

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

## Phase 6 — Security audit (25 December 2026; in progress)

### Reviewed controls
- Static route-mount review: /verify, /api/auth, /api/public/*, and /api/platform are mounted before the general school API gate. Platform routes require authenticate plus platformAdminOnly. The remaining /api routes require authenticate, requireSchoolMembership, subscription access, and Tier 1 access.
- School authentication derives the tenant from signed JWT membership claims, then revalidates the active user, membership and school on every request. Tenant context is propagated through AsyncLocalStorage and applied transaction-locally to PostgreSQL RLS settings.
- Teacher academic access uses school-scoped active assignment checks in the shared canTeach / canViewClass helpers. Student photo upload and deletion use the same class-assignment boundary; parent accounts are explicitly denied photo management.
- Student and profile photos are stored through the storage adapter. Route code does not call Cloudflare KV directly or return public object URLs.
- Public report verification uses a 256-bit random base64url bearer token and stores only its SHA-256 digest. The public lookup returns approved identity/period metadata without grades or averages. Student-photo lookup happens only after token validation and the school's separate verification-photo setting is enabled; the storage key is not returned to the client. The endpoint retains its 30-request / 15-minute limit.
- Password-reset tokens are random, single-use, SHA-256 digests with bounded expiry. Password reset and parent registration use bcrypt cost 12.
- API 500 responses hide database diagnostics. Duplicate-key responses now also omit PostgreSQL detail strings, which can contain conflicting key values.

### Remediations committed on dev
- Parent Portal signup, verification, login and password-recovery rate limiters now use the Cloudflare-aware client-IP key generator instead of Express's default IP resolution.
- Public school-registration throttling now uses the same Cloudflare-aware client-IP key generator.
- Parent email verification was tightened to the documented 10-minute expiry and 3-attempt maximum without adding database schema.
- PostgreSQL duplicate-key details are no longer echoed to API clients.
- Regression tests cover the client-IP limiter configuration, parent verification policy and duplicate-error privacy.

### Verification evidence
- Backend commit: 5b4b43f83e40e5d4219ead20b4e757c0f687f520.
- Backend CI run 51772706762: JavaScript validation and automated tests, disposable PostgreSQL tenant/RLS integration, and Cloudflare Worker bundle validation all passed.
- Cloudflare dev deployment run 51772706747: passed, including the workflow's deployed database-readiness smoke check.
- No live Neon SQL, migration, production environment, or main branch operation was performed.

### Remaining audit work
- Complete the route-by-route role matrix and cross-tenant read/write tests; the current source review and representative PostgreSQL RLS integration do not prove every route.
- Verify rate-limit behaviour under multiple Cloudflare isolates. The current in-memory store is not a globally coordinated counter.
- Decide the access-token / refresh-token and password-change session-revocation design before changing the current 8-hour JWT lifetime. This may require a schema change, so no such change has been made.
- Complete the frontend security review and authenticated browser tests for school, parent and platform roles.
- Keep payment-proof private storage and multi-role membership design as unresolved launch items.