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
- Refresh tokens are delivered only in an HttpOnly, Partitioned, Secure, SameSite=None cookie scoped to `/api/auth`. Separate cookie names are used for school members, platform administrators, and parents so sessions in different portals do not overwrite one another.
- Refresh and logout requests require the `X-Nextech-Refresh: 1` header plus an account-type header. Refresh attempts are limited to 10 per 15 minutes per hashed refresh-session token and client IP, avoiding a shared-IP throttle for staff behind a school NAT. Simultaneous refreshes receive a retryable 409 for a 10-second rotation grace period; replay after that grace revokes the session family.
- Logout, password changes, and password resets revoke refresh sessions.
- Refresh checks current account, school, and membership status before issuing a new access token.
- The refresh-session table has forced RLS. Platform authentication context manages sessions; school-member request context can revoke only that member's own sessions.
- Runtime database grants are explicit for `nextech_worker` and `nextech_api`. The Cloudflare Hyperdrive connection uses `nextech_worker`, which has `BYPASSRLS=false`. The separate `nextech_api` role has `BYPASSRLS=true` and is used by the Neon SQL connector; PostgreSQL membership metadata confirms `nextech_worker` is not a member of `nextech_api`. `nextech_api` is a member of `nextech_worker` with `INHERIT=false` and `SET=false`. Do not use `nextech_api` as an application connection role.
- The migration is additive and included in the disposable PostgreSQL migration integration sequence.

Implementation is deployed on `dev`. Backend CI run `51791116953` passed JavaScript/API tests, disposable PostgreSQL migration/RLS integration, and Worker bundle validation; Cloudflare dev deployment run `51791116912` passed. Frontend CI run `51790699354` passed syntax validation and the React production build; Render dev deployment commit `04b1d40241356a9a9fde638b52806db095fedbdc` is live. The PostgreSQL integration suite exercises school, platform and parent login/refresh, separate account-type cookies, token rotation, simultaneous refresh requests across tabs, delayed replay rejection and family revocation, logout revocation, secure cookie attributes, and guessed-ID cross-tenant student/class access (including a rejected cross-tenant delete that leaves the owner record intact). A real-browser check of cookie persistence and automatic renewal on the target mobile browser is still pending.


## Additional Phase 6 remediations
- Fixed the attendance edit-request decision SQL placeholder mismatch and added a pending-status update guard to prevent concurrent double-review; regression test added.
- Restricted class, student, dashboard, activity, assessment, result, and exam routes to the explicitly supported school roles (admin and teacher). The academic_coordinator role now fails closed on these broad data routes until its permission matrix is defined.
- Hardened both React and legacy cumulative-broadsheet CSV exports against spreadsheet formula injection by prefixing formula-leading cells with a text marker.
- Reviewed the React app for raw HTML injection sinks; no dangerouslySetInnerHTML or innerHTML use was found in react-app. The legacy announcement rich-text path uses the custom HTML sanitizer before rendering.

## Infrastructure review — legacy Render API services

On the Nextech Neon project, the Cloudflare Worker connection role `nextech_worker` was verified with `BYPASSRLS=false`. The separate `nextech_api` role has `BYPASSRLS=true` and is used by the Neon SQL connector. PostgreSQL confirms that `nextech_worker` is not a member of `nextech_api`, so the Worker cannot switch into that bypass role. Render does not reveal `DATABASE_URL` values, so the connection roles of older Render API services remain unverified. Do not use `nextech_api` for application traffic.

The separate Render static site `Nextech Testing` is still deployed from the `nextech/platform-admin-portal` branch. Its legacy `js/platform-api.js` client stores access tokens in localStorage and does not send credentialed requests or the new refresh/session-type headers. It will not automatically renew the new 15-minute access token. The React dev site `Nextech Testing React` on branch `dev` has the updated platform client. The legacy portal was not changed because the project workflow is restricted to `dev`; decide whether it should be retired in favour of the React dev portal or separately authorized for migration.

The current Nextech React dev site is configured to use the Cloudflare Worker API. Render service inventory also shows older API services still active, including `My-School-BackendI` on the GitHub `main` branch and legacy service(s) on `ibnu-abbas` / `smartschool-deployment`. The current React site's API configuration does not reference the `My-School-BackendI` URL. Render exposes the presence of `DATABASE_URL` but not its value, so the database project and database role used by those services could not be verified. Do not assume they share the Nextech database or that they are safe to disable. They were not modified during this audit. Confirm ownership and intended use before suspending or deleting any of them.

The `academic_coordinator` membership value exists in the schema, but its permission matrix is not yet defined. Class, student, dashboard, activity, assessment, result, and exam routes now fail closed for that role instead of inheriting broad administrator-style reads. Do not assign this role for operational use until its intended read/write scope is approved and implemented.

## Known security-policy differences
- Access tokens now expire after 15 minutes. Rotating refresh sessions expire 7 days after the latest rotation; logout and password changes/resets revoke sessions.
- School and platform login are limited to 5 requests per client IP per minute.
- Parent email verification now expires after 10 minutes and permits at most 3 incorrect attempts.
- Parent login remains limited to 20 requests per client IP per 15 minutes.
- Current membership schema stores one role per school membership; the target supports multiple roles.
- Payment-proof private storage is not configured.
- Express rate-limit counters still use the default in-memory store. IP keys are derived from Cloudflare's client-IP header, and refresh limits are additionally keyed by a hash of the refresh cookie, but counters are not globally coordinated across Worker isolates; distributed enforcement remains unverified.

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
- The additive refresh-session migration and its RLS policy were applied to the existing Neon database branch used by the dev Cloudflare Worker. That Neon branch is named `main`; it is the dev Worker database, not the GitHub `main` branch. No production database or GitHub `main` branch was changed.

### Remaining audit work
- Complete exhaustive route-by-route cross-tenant read/write testing; the current review and representative PostgreSQL integration do not prove every endpoint.
- Verify rate-limit behaviour under multiple Cloudflare isolates. The current in-memory store is not a globally coordinated counter.
- Perform a real-browser test of HttpOnly/Partitioned cookie persistence and automatic refresh on the target Android/mobile browser.
- Decide whether the legacy Render platform-admin portal should be retired or separately migrated; its current branch is outside the approved dev-only workflow.
- Map the database roles used by older Render API services before deciding whether any legacy service should be suspended or retired.
- Keep payment-proof private storage and multi-role membership design as unresolved launch items.
- The academic_coordinator permission matrix remains undefined; routes that expose school-wide academic records currently fail closed for this role.
- School/platform access tokens remain in browser localStorage (parent access tokens in sessionStorage). The 15-minute lifetime limits exposure, but an XSS vulnerability could still steal an access token.

## 26 December 2026 — profile-picture entitlement remediation

- Added the `profile_pictures` Tier 3 feature key and enabled it for the approved Tier 3 development release.
- All six school-staff profile-photo endpoints under `/api/profile-photos` now enforce the Tier 3 subscription gate after their existing role checks. This covers staff/admin self-service reads and writes, staff-photo reads, and administrator management of other staff pictures.
- Parent Portal self-service upload and delete endpoints enforce the shared `profile_pictures` Tier 3 entitlement. Upload additionally requires the school's existing `allow_parent_profile_photos` setting and an approved parent-school link. Viewing an existing parent profile picture remains available to an approved linked parent without a new Tier 3 gate.
- Added regression coverage for the Tier 3 mapping, all six protected staff routes, and preservation of the Parent Portal school-setting check.
- Backend commit: `56f40d925b97405f691161905c6aa705a5ffaeb1`.
- Backend CI run `51929746167` passed JavaScript syntax validation, the automated test suite, disposable PostgreSQL tenant/RLS integration, and Worker bundle validation.
- Cloudflare dev deployment run `51929746193` passed Worker bundle validation, deployment, and the deployed database-readiness smoke test.


### 26 December 2026 — Parent Portal profile-picture entitlement

- Added the shared `profile_pictures` Tier 3 entitlement check to Parent Portal self-service upload and delete operations. The check resolves the subscription for the linked school and returns clear HTTP 402 messages for non-Tier 3, ended, unavailable or read-only subscriptions.
- Parent uploads also retain the school's `allow_parent_profile_photos` setting and the approved parent-school link requirement. A Tier 3 school with the setting disabled receives the existing clear HTTP 403 message.
- Parent GET/view remains unchanged: a parent with an approved school link can view an existing profile picture regardless of the new write entitlement gate.
- Regression tests cover Tier 3 + toggle on, Tier 3 + toggle off, non-Tier 3 + toggle on, delete enforcement, and continued GET access.
- Backend commit: `c72d6534286d2cddfc6fb7cac2dabf15115c9e71`.
- Backend CI run `51933651910` passed all three jobs: JavaScript validation and automated tests, disposable PostgreSQL tenant/RLS integration, and Worker bundle validation.
- Cloudflare dev deployment run `51933651927` passed Worker bundle validation, deployment and the deployed database-readiness smoke test.


### 26 December 2026 — Route-by-route authorization and tenant isolation

- Added an integration route inventory covering all 213 literal handlers from the router modules mounted by `src/app.js`. The inventory verifies that imported route modules are represented and explicitly records the retired `/api/school-features` HTTP 410 behavior.
- Role matrix results: 160 school routes, 23 platform routes and 5 Parent Portal routes were probed with the five requested identities (school admin, teacher, parent, platform admin and unauthenticated). Public and public-auth routes were exercised without bearer credentials; protected account settings routes received their own role checks.
- Cross-tenant tests used actual School B IDs across student, class, subject, assessment, announcement, assignment, exam, attendance, parent-link, section, membership and teacher records. School A responses contained no School B sentinel data, and all targeted School B rows survived read/write probes.
- The first fresh-database runs exposed missing Worker table grants on Parent Portal, term-attendance, announcements, assignments, classes, exams, report signatures, result corrections and subjects. The final migration grants the existing `nextech_worker` role the same table/sequence privileges already present in the dev database, while keeping legacy `report_templates` and `report_template_versions` read-only. It does not change `nextech_api`, role credentials, bootstrap workflows, or RLS policies.
- The final disposable PostgreSQL run completed with zero HTTP 5xx responses across the route matrix. Backend CI run `51963224344` and Cloudflare dev deployment run `51963224360` passed on commit `7846fa6472d39cc1a1de9189e627c0919af6ac2a`.


### 26 December 2026 — Academic coordinator, private proof storage and membership-bound sessions

- Academic coordinators are restricted to read-only GET/HEAD access to `/api/classes`, `/api/sections`, `/api/subjects`, `/api/students`, `/api/assessments`, `/api/assignments`, `/api/attendance`, `/api/term-attendance`, `/api/exam-papers`, `/api/reports`, `/api/results`, `/api/promotions`, `/api/grading-config` and `/api/school-report` for their active school membership. All writes and non-academic endpoints are denied before route handlers. Class/teacher access helpers permit academic coordinators only for these read requests.
- Private payment proof storage is prepared in the existing `STUDENT_PHOTOS` KV namespace. Keys are `payment-proofs/{schoolId}/{uploaderId}/{proofId}`; the adapter returns bytes and content type, not a URL. The access helper requires the uploader or a school admin whose active school matches the proof. There is no active payment-proof upload/download workflow yet; legacy feature-order proof endpoints remain retired (HTTP 410). No R2 or new service was added.
- Login and refresh sessions are verified to bind to one selected membership, school and role. The integration test covers one user with academic-coordinator membership in School A and teacher membership in School B; refresh preserves the chosen role, and an active access token cannot be used to switch schools.
- Final integration matrix: 213 route declarations; 160 academic-coordinator checks; zero HTTP 5xx responses. Backend CI run `51966500014` and Cloudflare dev deployment run `51966499975` passed on `ba87dfb006b58c7aae808a04e4b1c1d0914a8761`.


### 26 December 2026 — Cross-isolate authentication rate limiting

- Added native Cloudflare Workers Rate Limiting bindings for school/platform login and school selection, parent login, account recovery, password reset/email verification and refresh. Shared limits are 5, 20, 5, 10 and 10 requests per 60 seconds respectively, keyed by the existing normalized client-IP generator and separated by action scope.
- The new shared middleware runs before existing Express rate limiters; their existing longer windows and local behavior remain. Non-Worker Node/Render environments continue using the Express limiter. Worker startup rejects missing rate-limit bindings so production cannot silently fall back to per-isolate-only enforcement.
- Added unit coverage for shared counters across separate request contexts, per-IP bucket separation, local fallback and fail-closed behavior when the binding errors. No new package, database, KV namespace, Durable Object, paid service or secret change.
- Cloudflare Rate Limiting counters are approximate/eventually consistent within a Cloudflare location; different locations do not share one strict global counter. Strict worldwide limits would require a separate coordination design and were not added.
- Backend CI run `51967968507` and Cloudflare dev deployment run `51967968397` passed on `1fd5a5d28cd0e5c2c69fb6de52895c056199b0fd`.


### 26 December 2026 — Secret inventory and database-role risk review (no rotation)

- Render exposes environment-variable names only through the connected API; Cloudflare Worker secret listing exposes names only; the Vercel frontend project has no environment variables. Names overlap, but actual value equality is unverified. Render linked environment groups are not included in the listing.
- Cloudflare Worker secrets identified by name: `JWT_SECRET`, `BREVO_API_KEY`. Current Worker Hyperdrive connects to database `nextech_sms` as `nextech_worker`; its password is not retrievable from the API.
- Read-only Neon role inspection on the dev branch found `nextech_worker` has `BYPASSRLS=false`, no database/role creation or replication privileges, and 77 table grants. `nextech_api` has `BYPASSRLS=true`, CREATE DATABASE/ROLE and replication privileges, membership in `neon_superuser`, schema CREATE and 77 table grants. Do not assume a Render service uses `nextech_api` until its `DATABASE_URL` is fingerprinted and role-mapped.
- No secret or DB password was retrieved or rotated. The safe staged rotation plan is: fingerprint first; map every consumer and DB role; stage a least-privilege replacement DB login; migrate and health-check consumers one at a time; only then revoke old credentials. For JWT signing secrets, coordinate a dual-key/session expiry transition. For provider API keys, replace in parallel, test delivery, then revoke old keys. Default/test passwords require separate production-use verification.


### 26 December 2026 — Dependency audit

- Backend `npm audit`: zero vulnerabilities (CI run `51969367322`).
- React frontend `npm audit`: 8 findings (2 critical, 4 high, 2 moderate) (CI run `51969701744`). Critical: jsPDF and Vite. High: DOMPurify (through jsPDF), React Router, Zod and xlsx. Moderate: esbuild and react-router-dom.
- npm's available fixes for the critical/high findings require major updates (jsPDF 4.x, Vite 8.x, React Router 7.x, Zod 4.x) or no fix is available (`xlsx`). No safe patch/minor fix was available, so no dependency or lockfile was changed. Compatibility review is required before major upgrades.
- The React app currently has no committed lockfile; CI resolves the dependency tree using `npm install`. Treat the audit as the tree resolved in the recorded CI run, not a reproducibly pinned dependency graph.
