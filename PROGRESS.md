# NEXTECH SMS — Engineering Progress

**Updated:** 30 December 2026  
**Working branch:** `dev` only. `main` is untouched.  
**Purpose:** Current implementation and launch-readiness status. This file supersedes the stale December 15 billing-only progress snapshot.

## Phase status

| Phase | Scope | Status | Evidence / qualification |
|---|---|---|---|
| 0 | Result-sheet foundation and fixed layouts | Complete | Owner accepted the fixed-layout baseline; shared renderer and data contract retained. |
| 1 | Template gallery and per-section selection | Complete | Four registered sample designs and per-section `designByLevel` flow are recorded in frontend source. |
| 2 | Result-sheet templates, data and PDF layout verification | Complete with owner-reported live checks | Four-template flow and PDF layout work implemented; owner reported result generation working. Full final regression is still checklist item 9. |
| 3 | Student passport photos and role/class access | Implemented; owner test evidence recorded historically | Admin/teacher scope rules are documented. Re-run in final regression. |
| 4 | Staff/admin/parent profile pictures | Implemented; entitlement tests green | Staff/admin and parent write routes require Tier 3; parent view remains available. Parent toggle applies to upload; delete remains possible. |
| 5 | QR publish and verification | Implemented; owner-reported manual verification | Owner reported QR verification and result generation working. Re-run in final regression. |
| 6 | Security audit, regression and cleanup | **In progress** | Checklist below remains open. |

## Approved feature work — 30 December 2026

| Workstream | Status | Evidence / qualification |
|---|---|---|
| Parent-school chat stage 1 | Implemented in backend source; Neon dev schema applied | Added tenant-scoped conversation/message tables, forced RLS, composite school foreign keys, 90-day expiry metadata, 2,000-character plain-text limit, Tier 2 `parent_school_chat` key, and REST routes. Migration rehearsed on a temporary Neon branch and applied to the dev branch. The schema migration was validated on a temporary Neon branch and applied to the development branch. Route and tenant-boundary regression tests were added; latest CI and Worker deployment are pending final runs. |
| Parent-school chat stages 2–4 | Not started | Staff/parent screens; Durable Object relay and polling fallback; reporting, blocking, quiet hours, unread badge and scheduled cleanup remain later stages. |
| Local report-comment bank | Not implemented; wording awaiting owner approval | The earlier proposed list was rejected as incorrect. No comment bank was added or enabled. Academic categories must follow each school's existing grading bands; attendance and trait thresholds remain central configuration. |
| Gemini / external AI | Disabled | No Gemini calls or external AI processing are approved. |

## Recent verified change

- Parent profile-picture upload and delete now require the `profile_pictures` Tier 3 entitlement. Upload also requires `allow_parent_profile_photos`; delete remains available when uploads are disabled. Existing photo viewing remains available.
- Source/documentation commit live on the backend `dev` branch: `f33ea5a14affa00590858c038a1f84beaa6f8ed1`.
- Backend CI run [51933786241](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51933786241) passed JavaScript validation/tests, disposable PostgreSQL tenant/RLS integration, and Worker bundle validation.
- Cloudflare deployment run [51933786240](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51933786240) passed validation, deployment and deployed DB-readiness smoke test.
- The three approved legacy Render services were suspended (not deleted) after the user's platform-login confirmation: `My-School-BackendI`, `My-School-Backend (ibnu-abbas)`, and the old static `nextech-testing.onrender.com`. `smartschool-api`, `ibno-abbas-backend-testing`, and the React testing frontend remain active.
- The React testing frontend is on `dev` at `c997b7f42e9d40bf67b69fd7f9082308f1e07a38`; Render deploy `dep-dcnspdk9v7es73co8r7g` is live and the service remains active. Frontend CI run `51960092082` passed. Reconfirm after frontend-affecting changes.

## Autonomous launch-readiness checklist

Items are updated in order. A status is not complete merely because a static review or isolated unit test passed.

| Item | Work | Status | Commit / notes |
|---|---|---|---|
| 1 | Reconcile `AGENTS.md` and `PROGRESS.md` across both repos | **Done** | Backend commit `5ffa2d6`; frontend commit `f07d10e`. Backend CI `51959733823`, Cloudflare deploy `51959733787`, frontend CI `51959752640`, and Render deploy `dep-dcnso1142hec73cj569g` all passed/live. |
| 2 | Route-by-route authorization and tenant isolation matrix for platform admin, school admin, teacher, parent and unauthenticated callers, including guessed foreign-school IDs | **Done** | 213 route declarations exercised; 160 school, 23 platform, 5 parent-only and 21 public/auth routes. Foreign School B IDs were probed and records remained intact. Backend CI `51963224344` and Cloudflare deploy `51963224360` passed on `7846fa6`. |
| 3 | Apply defaults: restricted academic coordinator, private KV payment proofs, one active role/school per session | **Done** | Academic coordinator GET allowlist is enforced across all 160 school routes; private KV proof storage/access boundary and one-membership-per-session/refresh tests pass. No payment-proof upload flow is active. |
| 4 | Cross-isolate rate limiting | **Done** | Five built-in Cloudflare Rate Limiting bindings now share auth burst counters across isolates within a location; existing Express windows remain. Unit tests, backend CI and Worker deployment passed. Per-location eventual consistency is documented. |
| 5 | Non-disclosing secret fingerprint comparison and safe rotation plan | **Blocked** | Provider APIs expose names only; actual values cannot be fingerprinted from this session. No values were read or rotated. Await owner-run HMAC fingerprints from Render environments and a safe Worker fingerprint. |
| 6 | Legacy services | **Done** | Reverified: My-School-BackendI, ibnu-abbas API and old nextech-testing portal remain suspended; smartschool-api, ibno-abbas-backend-testing and nextech-testing-react remain active. No deletion. |
| 7 | `npm audit` in both repositories | **Blocked** | Backend: 0 vulnerabilities. React frontend: 8 findings (2 critical, 4 high, 2 moderate); all high/critical fixes require major upgrades or have no fix. No safe patch/minor update was available; no dependencies changed. |
| 8 | Render SPA rewrite and README branch references | **Blocked (dashboard action)** | Frontend README corrected to `dev`; Render rewrite is not exposed by the connected Render tools and the service is not Blueprint-managed. Owner must add `/*` → `/index.html` as a Rewrite in Render Dashboard. |
| 9 | Real-flow regression | **Blocked (owner live tests)** | Automated backend/frontend regression passed; live school-data, QR/photo, email-delivery and Android browser checks require the owner's account/device. Evidence and exact test list are in `docs/PHASE6_LAUNCH_READINESS_REPORT.md`. |
| 10 | Final plain-language readiness report | **Done** | `docs/PHASE6_LAUNCH_READINESS_REPORT.md` records completed work, blockers, owner tests, deferred work and risk meanings. |

## Owner-only tests to batch at the end

- Real Android browser refresh-cookie persistence and automatic renewal.
- Live login with the owner's account (school staff by email and phone, and platform admin).
- Any visual/browser checks that cannot be truthfully reproduced by CI or API tests.

Do not stop autonomous work for these. Record exact steps and expected results for one final owner test session.

## Rules

- Work only on `dev`; never touch `main`.
- Follow `AGENTS.md`; do not delete data, databases, services or branches; do not rotate secrets; do not add dependencies or paid services.
- Do not weaken/delete tests. Keep commits small and update this file after each checklist item.
- Report automated CI and actual deployment separately. A green build is not deployment proof.
- Keep legacy services suspended, not deleted. `smartschool-api` and `ibno-abbas-backend-testing` must remain active.
- Historical billing PRs and the December 15 documentation snapshot are background history, not the current phase/status.


## Phase 6 Item 2 — Route authorization and tenant isolation (completed)

- Added a generated integration matrix for all 213 literal route handlers from every mounted router module. It also checks that every route module imported by `src/app.js` is represented, with `schoolFeatures.js` explicitly excluded because the app deliberately returns HTTP 410 for that retired API.
- Protected route coverage: 160 school routes tested with unauthenticated, school-admin, teacher, parent and platform-admin identities; 23 platform routes tested across the same identities; 5 parent-only routes tested across the same identities. Public and public-auth handlers were invoked without a bearer token. The four protected account identity/profile settings routes were tested separately across roles.
- Cross-tenant probes used real School B IDs for classes, students, subjects, assessments, announcements, assignments, exam papers, attendance requests, parent links, sections, memberships and teacher identities. Read/write attempts from School A did not return School B sentinel content, and post-probe database assertions confirmed the School B fixtures remained intact.
- Root liveness, `/api/health` and `/api/health/db` passed. The latest route matrix recorded 213 handler declarations and zero HTTP 5xx responses.
- The fresh-install migration `migrations/20261226_parent_school_profiles_worker_grants.sql` now aligns `nextech_worker` table/sequence grants with the existing dev database, while preserving read-only access to `report_templates` and `report_template_versions`. It does not alter `nextech_api`, credentials, bootstrap workflows, or RLS policies.
- A read-only privilege audit of the existing Neon dev database confirmed its Worker grants already matched this contract, so no direct database write was needed.
- Final backend code/test commit: `7846fa6472d39cc1a1de9189e627c0919af6ac2a`. Backend CI run [51963224344](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51963224344) passed all three jobs. Cloudflare dev deployment run [51963224360](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51963224360) passed.
- Frontend was unchanged for this item. Its current `dev` CI run [51960092082](https://github.com/Umar-dahiru/My-school-frontend/actions/runs/51960092082) passed, and Render deployment `dep-dcnspdk9v7es73co8r7g` remains live on branch `dev`.


## Phase 6 Item 3 — Approved launch defaults (completed)

- `academic_coordinator` now has read-only GET/HEAD access to the explicit academic route allowlist in `src/middleware/auth.js`. The global Worker middleware rejects all writes and non-academic endpoints with HTTP 403. Class, subject, attendance and term-attendance access helpers recognize the role only for these read requests. The integration route matrix checked the coordinator against all 160 school handlers.
- Payment proofs use the existing `STUDENT_PHOTOS` KV namespace through `currentPrivateFileStorage()`; `paymentProofStorageKey()` scopes keys by school, uploader and proof ID; `canAccessPaymentProof()` permits only the uploader or a same-school admin. The adapter returns bytes/metadata, never a public URL, and accepts PDF/JPEG/PNG. No R2, new KV namespace or dependency was added.
- There is no active payment-proof upload/retrieval workflow in this release. Legacy feature-order payment endpoints remain HTTP 410; the active subscription response contains no public proof URL and the public proof lookup probe is not accessible. The KV adapter and authorization helper are ready for a future authenticated Worker route.
- One user with an academic-coordinator membership in School A and a teacher membership in School B was tested. Password login returns a school-selection challenge; each selected access/refresh session remains bound to one membership, school and role. Refresh preserves that binding; an active access token cannot be reused as a school-selection challenge; cross-school reads are denied.
- Unit and disposable PostgreSQL integration tests passed. The final matrix reported 213 route declarations, 160 coordinator route checks, and zero HTTP 5xx responses. Backend CI run [51966500014](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51966500014) passed all three jobs; Cloudflare dev deployment run [51966499975](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51966499975) passed on code commit `ba87dfb006b58c7aae808a04e4b1c1d0914a8761`.


## Phase 6 Item 4 — Cross-isolate rate limiting (completed)

- Added five built-in Workers Rate Limiting bindings in `wrangler.jsonc`: school/platform login (5/minute), parent login (20/minute), recovery (5/minute), reset/verification (10/minute), and refresh (10/minute).
- Added `cloudflareRateLimit()`, which uses the existing normalized client-IP key generator and request-scoped Worker bindings. It runs before the existing `express-rate-limit` middleware, so the existing longer per-isolate windows remain in place. Local Node/Render execution falls back to the existing Express limiter; Worker startup fails closed if a required shared binding is missing.
- No dependency, database, KV namespace, Durable Object, paid service or secret was added or changed. The namespace IDs are Wrangler configuration identifiers, not provisioned storage resources.
- Unit tests simulate separate isolate contexts sharing the same binding, separate IP buckets, local fallback and binding failure (503). Backend CI run [51967968507](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51967968507) passed all three jobs. Cloudflare dev deployment run [51967968397](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51967968397) passed, including the deployed Worker/database readiness smoke test, on code commit `1fd5a5d28cd0e5c2c69fb6de52895c056199b0fd`.
- Limitation: Cloudflare's built-in counters are approximate and shared within each Cloudflare location, not globally across all locations. Strict worldwide limits would require a different coordination primitive; that was intentionally not introduced under the no-new-service default.


## Phase 6 Item 5 — Secret inventory and rotation gate (blocked pending fingerprints)

- Render environment-variable listings expose names only, not values. The current inventory shows `DATABASE_URL`, `JWT_SECRET` and `DEFAULT_TEACHER_PASSWORD` names across all four Render backend services; `GMAIL_APP_PASSWORD` and `TEXTFLOW_API_TOKEN` are also present on `smartschool-api` and the legacy `ibnu-abbas` API. `TEST_ADMIN_PASSWORD` appears only on `ibno-abbas-backend-testing`. These are name overlaps, not proof of equal values. The two static frontend services report no environment variables. Linked Render environment groups are not included by the available listing.
- Cloudflare Worker secret listing exposes names only: `JWT_SECRET` and `BREVO_API_KEY`. Their values are write-only through the available API. The Vercel frontend project reports zero environment variables.
- Cloudflare Hyperdrive configuration identifies the current Worker database user as `nextech_worker` on `nextech_sms`; its password is not returned.
- Read-only Neon catalog audit on dev branch `br-sweet-sky-bgy4yap7`: `nextech_worker` is a login role with `BYPASSRLS=false`, no CREATE DATABASE/ROLE or replication privilege, and 77 table grants (302 privilege rows). `nextech_api` is a login role with `BYPASSRLS=true`, CREATE DATABASE/ROLE and replication privileges, membership in `neon_superuser`, schema CREATE, and 77 table grants (539 privilege rows). It also has an admin-option membership in `nextech_worker`. This is a high-privilege role; no Render service can yet be confirmed as its consumer because `DATABASE_URL` values are hidden.
- No actual value fingerprints can be computed with current connector permissions. Do not infer equality from matching names. No secrets or database passwords were read, exposed, or rotated.
- Safe rotation order (not authorized or executed): (1) obtain HMAC fingerprints for the sensitive Render variables and a protected Worker-side fingerprint; (2) map each `DATABASE_URL` to its DB role; (3) stage a new least-privilege DB login and update one consumer at a time, validate, then revoke the old login only after all consumers are confirmed; (4) coordinate any `JWT_SECRET` change with a dual-key/session-expiry plan; (5) replace Brevo/Gmail/Textflow keys in parallel, test delivery, then revoke old keys; (6) treat default/test passwords separately after proving whether production accounts use them. Owner approval is required before any rotation.
- Owner-only follow-up: run the HMAC fingerprint procedure in each Render service and obtain a Worker-side HMAC fingerprint. See the final report for the one-time safe procedure.


## Phase 6 Item 6 — Legacy service suspension (verified)

- `My-School-BackendI` (`srv-db6eech42hec73bus76g`), `ibnu-abbas` API (`srv-db6erl2d0e5s73ag0ra0`) and the old static `nextech-testing.onrender.com` portal (`srv-dccah7jrjlhs73eh0v8g`) are still suspended by the user. They were not deleted.
- `smartschool-api` (`srv-dc49q0l6e07s73ejcjm0`) and `ibno-abbas-backend-testing` (`srv-dbsog86c6qcc739noqs0`) remain active as requested. `nextech-testing-react` (`srv-dcfh28avcj2c73d6965g`) remains active on `dev`.


## Phase 6 Item 7 — npm audit (blocked on major dependency decisions)

- Backend root audit: `npm audit` reported **0 vulnerabilities**. Evidence: Backend CI run [51969367322](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51969367322), audit output `found 0 vulnerabilities`.
- React frontend audit: **8 findings** — 2 critical, 4 high, 2 moderate. Evidence: Frontend CI run [51969701744](https://github.com/Umar-dahiru/My-school-frontend/actions/runs/51969701744). Findings:
  - Critical: `jspdf` (current declared range `^2.5.2`), fixed version offered by audit is `4.2.1` (major); `vite` (current declared range `^5.4.14`), fixed version offered is `8.4.6` (major).
  - High: `dompurify` (transitive through the jsPDF dependency path; fix requires jsPDF major update), `react-router` (fix requires `react-router-dom 7.18.8`, major), `zod` (fix requires `4.6.7`, major), and `xlsx` (no fix available in the npm audit result).
  - Moderate: `esbuild` (fix path requires Vite major update) and `react-router-dom` (fix requires major version 7).
- No high/critical finding had a safe patch/minor fix. No package version, lockfile, or dependency was changed. Do not force major upgrades without compatibility work: jsPDF and Vite affect PDF output/build tooling; React Router affects navigation; Zod affects validation; xlsx has no published fix reported by npm.
- The React workspace currently has no committed `package-lock.json`; the audit ran against the dependency tree resolved by `npm install` during CI. Reproducible pinning should be addressed with the major-upgrade work, not silently introduced during this audit.
- Frontend CI run `51969701744` passed, including the report-only audit step and production build. Render deployment `dep-dcnu01om7kps738nsnd0` is live. Backend CI and Cloudflare deployment for the inventory docs also passed.


## Phase 6 Item 8 — Render SPA rewrite and branch documentation (partially complete)

- Updated the frontend README: the active React static site `nextech-testing-react.onrender.com` tracks `dev`, publishes `react-app/dist`, and the old `nextech-testing.onrender.com` portal is suspended (not deleted). Backend README contains no claim that `main` is the testing branch.
- The required Render rule is Source `/*`, Destination `/index.html`, Action `Rewrite`. Render's connected toolset exposes service inspection and deploys but no add/update route action; the active static site is not managed by a Render Blueprint. I did not create a new service or Blueprint and did not change service settings indirectly.
- Owner-only action: open the Render static site dashboard for `nextech-testing-react` and add the rewrite rule above in **Redirects/Rewrites**. Render's official docs describe this exact SPA fallback and dashboard workflow: https://render.com/docs/redirects-rewrites.


## Phase 6 Item 9 — Final regression evidence (automated complete; owner live checks pending)

- Backend CI [51970546709](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51970546709) passed the JavaScript tests and disposable PostgreSQL tenant/RLS integration. The integration exercises email login, international-format phone login, platform login, refresh rotation/replay, password-reset request and single-use token completion, and confirms the new password can log in. It does not send a real provider email.
- Cloudflare dev deployment [51970546612](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51970546612) passed Worker validation, deployment and database-readiness smoke test.
- Frontend CI [51970579759](https://github.com/Umar-dahiru/My-school-frontend/actions/runs/51970579759) passed. `reportDesigns.test.js` covers the four sample designs (`classic-green-sample`, `classic-blue-sample`, `coming-kings-original-sample`, `citadel-original-sample`). The CI PDF-fixture artifact generated PDFs for all four: 14 subjects fit one page; 15 subjects render as two pages; 42-student batch fixtures produce 42 pages. Backend `documentTemplatesApi.test.js` exercises tenant-owned report data assembly and PDF preview through the API route, with a mocked DB dependency.
- Photo coverage: `studentPhotoAccess.test.js`, `studentPhotoStorage.test.js` and `profilePhotoEntitlement.test.js` cover access/storage boundaries and staff/admin/parent Tier 3 gates. They are automated tests, not a live file-upload session.
- QR coverage: `reportVerificationSecurity.test.js` checks token and lookup security contracts. The PDF fixture images do not include an issued verification token, so they do not prove QR image placement in the generated PDF. The owner previously reported live QR verification working; repeat the publish/scan/verify flow against real school data.
- Password reset integration verifies generic request response, token single-use and login with the new password. Actual email delivery was previously owner-confirmed, not re-sent by this automated test.
- Render deploy [dep-dcnu3i7b9u1s73ec4ae0](https://dashboard.render.com/static/srv-dcfh28avcj2c73d6965g) is live on `dev`. Owner must still test real platform/staff login, real school-data result sheets/QR, student and profile photo upload/view, parent Tier 3/toggle behavior, reset email delivery and Android refresh-cookie/deep-link behavior.


# PRE-LAUNCH CHECKLIST

## 1. What I must test

- [ ] Sign in as platform admin.
- [ ] Sign in as school staff using email, then sign in using phone.
- [ ] Generate real-school results using all four templates. Check comments, signatures, footer and QR placement.
- [ ] Publish a result, scan its QR code with a phone, and confirm the verification page shows the correct school, student, class, term and session.
- [ ] Upload and view student photos and staff, admin and parent profile photos. Check the parent Tier 3 and school-toggle rules.
- [ ] Request a password reset, receive the email and complete the reset.
- [ ] On Android Chrome, check that login stays active, refresh works and reloading a nested page does not show a 404.

## 2. What must be done before the first real school

- [ ] Rotate all secrets: database credentials, JWT secrets, email/API keys, and any default or test passwords. First identify every service using each value, then rotate in a planned order and test each service. Do not leave old credentials active.
- [ ] Restrict nextech_api to the minimum permissions needed, or retire it after every service using it has moved to a safer database role. It currently has powerful database permissions and can bypass row-level security.
- [ ] Review smartschool-api and ibno-abbas-backend-testing. Suspend them if they are not needed; otherwise document their purpose, owner, users and secrets. Do not suspend a service that still handles a required live task.
- [ ] Upgrade frontend dependencies one library at a time. Start with the libraries that have critical or high security findings. After each update, run the full tests and generate/inspect PDFs using all four report templates before moving to the next library.
- [ ] Create a separate production environment with its own production configuration, secrets and database. Confirm the production app cannot accidentally use the development database or development credentials.
- [ ] If I have a payment card and approve the storage cost, move student and profile photos from the current storage to a private R2 bucket. Keep access private and serve photos only through authorized application requests. If there is no card or no approval, keep the existing storage for now.

## 2 January 2027 — Subscription payment journey audit and hardening

- Cloudflare Worker logs showed four HTTP 409 responses from `POST /api/billing/quote` and one 409 from `POST /api/billing/invoices` during the user's renewal attempts. The event telemetry does not retain the response body, so the exact original 409 messages cannot be recovered. Later invoice and payment-submission requests returned 201.
- The existing dev database contains two unreviewed submissions for the test school `Fake school`: Tier 2 invoice `NXT-INV-2027-000001` (₦54,400) and Tier 3 invoice `NXT-INV-2027-000003` (₦81,600). Both remain `pending_review`; neither has a receipt or review timestamp. Invoice `NXT-INV-2027-000002` remains invoiced without a payment submission. No payment was confirmed or any record deleted.
- Tier 3 was incorrectly marked `live` and available in the dev database despite the owner's Coming soon decision. Added `20270102_tier3_coming_soon.sql` and applied the same update to the existing dev Worker database: Tier 3 is now `coming_soon` and unavailable. Existing quotes and payments remain unchanged.
- Added server-side renewal quote reuse for the same school/term/tier to prevent duplicate invoices; a different outstanding plan returns a clear conflict. Payment submission now fails closed until official bank name, account name and account number are configured. Platform Admin confirmation refuses unavailable tiers.
- The Platform Admin billing endpoint had no requests in the observed six-hour window. Platform Admin APIs initially returned 401, then later returned 200/304 after a fresh sign-in. The dashboard lacked a Billing & Renewals link; frontend navigation now exposes it and expired sessions redirect to platform login.
- Repeated `GET /api/platform/schools` requests were traced to an unstable parsed user object in the Platform Operations effect dependency. Frontend now memoizes the platform user to prevent repeated refreshes.
- Separate Cloudflare errors remain outside this billing fix: student photo-filter requests (`photoStatus=has_photo`) returned 500 because a SQL filter condition had no placeholder; the daily `0 3 * * *` scheduled task failed on 1 and 2 January with a Neon connection-creation timeout. These were not changed as part of the billing work.
- Backend CI [53271680540](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53271680540) and Cloudflare dev deployment [53271680556](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53271680556) passed on commit `51992d0675cd0d53b7cc72f0b52da92720c4ba28`.
- Billing settings now read private Cloudflare Worker variables, not hard-coded source values. **Still required:** configure `BILLING_BANK_NAME`, `BILLING_ACCOUNT_NAME`, `BILLING_ACCOUNT_NUMBER` and `BILLING_WHATSAPP_NUMBER` in Worker Variables and Secrets, then perform an authenticated end-to-end test of school invoice creation, payment submission and Platform Admin confirmation. Do not commit bank details to the public repository or confirm the existing test submissions.

## 1. What I must test

- [ ] Use a dedicated dev test school to exercise trial, due-soon, grace and read-only; test the exact boundary dates with the controllable-clock suite.
- [ ] Verify every inventoried school write group returns HTTP 402 with a stable code in read-only; verify safe school reads, export/print/download, parent published results and public QR verification remain available.
- [ ] Test parent/teacher/school-admin denial of payment confirmation and successful Platform Admin confirmation, receipt creation and school notification.
- [ ] Test cross-school guessed student, invoice, notification and parent-child IDs; confirm they return no foreign data.
- [ ] Test the trial extension once-only rule, scheduled downgrade, suspend/reactivate and late payment term extension.
- [ ] Verify reminder notices at 7 days, due date, grace start and read-only using the controllable clock.

## 2. What must be done before first real school

- [ ] Fill the bank name, account name, account number and WhatsApp contact in `src/config/billingSettings.js`; deploy the settings change to dev and verify the payment instructions.
- [ ] Complete the dedicated test-school walkthrough with school admin, teacher and linked parent accounts; verify direct refresh and browser console on the deployed React app.
- [ ] Confirm the school's report-period start/closing dates before issuing an invoice. Verify the student-count and price snapshot and next-term billing behavior.
- [ ] Independently verify a real bank transfer before using Platform Admin payment confirmation. Do not treat “I have paid” as proof of payment.
- [ ] Do not onboard a real school until tenant isolation, read-only safe access, QR verification, parent published results and receipt/notification flows have been checked manually.

## 3. What can wait

- [ ] Build the private payment-proof upload and download feature when the billing workflow is ready.
- [ ] Add online card checkout and lifecycle email reminders only after owner approval and a sustainable free/paid service decision.
- [ ] Consider stricter worldwide rate limiting if the current Cloudflare per-location limits are not enough.
- [ ] Add stronger account lockout rules after launch requirements are clear.
- [ ] Expand academic_coordinator permissions only after the school defines exactly what this role should be allowed to change.
- [ ] Improve monitoring, reports and other non-essential features after the first school is operating safely.

## 2026-12-30 — QR verification and photo privacy

### Phase 0 — QR verification lifecycle
- Rechecked the current dev backend source and the connected Neon schema/functions.
- Confirmed the revoked_at field, lookup function and report-data-change revocation triggers exist.
- Report generation inserts a new token without invalidating earlier tokens.
- Revoked tokens are returned as Outdated; unknown tokens are returned as Invalid.
- No new table or migration was created for this check.

### Phase 1 — Photo privacy implementation
- Profile photo write routes are self-service only. The old admin POST/DELETE /profile-photos/:role/:id routes were removed.
- Student photo writes are restricted to school administrators. Teachers retain assigned-class photo viewing only; their write requests are denied.
- Parent Portal student listing and photo routes return only approved linked children in the selected school.
- Parent student-photo upload is add-only and requires the existing Tier 3 feature entitlement and an active subscription.
- The database update is conditional (photo_path IS NULL). A losing upload is deleted from private storage; cleanup failure is surfaced rather than hidden.
- JPEG validation and the existing private storage adapters are retained. No public photo URLs are introduced.
- Add/change/removal actions use the existing activity_logs table. No new audit table was added.
- Existing photos were not deleted.
- The React student-photo panel is read-only for teachers. The Parent Portal displays Add photo only for eligible linked children and displays “Contact the school to change this photo.” once a photo exists.
- Admin/teacher profile records no longer expose controls to edit another person's profile photo. Each user retains their own profile-photo controls.

### Phase 1 — verification and deployment
- Backend CI: **passed** on fbddbb20c6cbe60d09dccf614a038d8c646573de.
- Cloudflare dev deployment: **passed** on fbddbb20c6cbe60d09dccf614a038d8c646573de.
- Frontend CI: **passed** on 7165e13b97b10ca867301918c71a636744e93e26.
- Render React preview static-site deployment: **passed/live** on 7165e13b97b10ca867301918c71a636744e93e26.
- The old Render backend test service is still suspended and points to a non-dev branch. It was not resumed or repointed. Cloudflare remains the deployed API runtime.
- Photo authorization, route-contract, parent-link/Tier 3, JPEG and two-parent race/cleanup tests were added and passed in Backend CI.

### Removed or restricted paths
- Removed: administrator writes to another administrator/teacher profile photo via /profile-photos/:role/:id.
- Restricted: the existing student photo POST and DELETE endpoints to school admins only; teacher uploads/changes/removals are no longer allowed.
- No stored photo files were removed.

### BEFORE LAUNCH
- Add an audited platform-owner emergency removal process for inappropriate staff or parent profile photos. Do not build it in this phase. It must require a reason, record the actor/time/target, and preserve the photo-removal audit trail.

### Task B — paid-later planning
- PAID_LATER.md records current free limits, usage estimates for 1/10/50 schools, budget estimates, switches/adapters and exact activation steps.
- No paid provider, paid plan, payment method, card, new Worker, database or dependency was enabled.

## 2026-12-30 — Phase 2 and Phase 3 reports prepared (no feature build)

### Phase 2 — parent-school chat audit
- The current ParentChat React screen is a demo/local-state screen. It uses mock messages and does not call a chat API.
- The backend has no chat, conversation or message tables and no private-chat routes. The database check for table names containing chat, conversation or message returned no rows.
- Existing parent-school links and email messaging are Tier 2 capabilities. The private chat feature has no current feature key or entitlement. School notices and announcements remain separate from chat.
- Proposed tier: Tier 2 Communication, with a new parent_school_chat entitlement only after approval.
- Proposed rules: approved linked parents can contact their child's assigned class teacher and school office; teachers/office can contact parents of their students; no parent-to-parent or student chat; no attachments; plain text up to 2,000 characters; no user deletion; staff block/unblock; report-message action; rate limits; school quiet hours; in-app unread badge only.
- Proposed privacy: school_id on every record, composite school-bound foreign keys and tenant RLS, teacher access only to parents of assigned students, and no admin browsing of private conversations. Reported messages may be reviewed only through an audited, narrowly scoped review action.
- Proposed transport: Neon is the message source of truth. Save first through the authenticated Worker route, then broadcast through one SQLite Durable Object relay per school. Use a short-lived connection token, re-check membership and parent link on conversation open, deduplicate by message ID, reconnect with backoff, and use 30-second polling fallback when WebSockets are unavailable. No SMS, WhatsApp or email alerts.
- Durable Object free-plan probe: a SQLite-backed ChatRelayProbe class was added to the existing Worker (no new Worker or external database). The Cloudflare deployment and CI smoke test verified a real WebSocket Hibernation API handshake plus a SQLite write/read on the Free plan. The temporary public probe path and smoke workflow step were removed after the successful test; the test class/binding remains. No paid plan or card was used.
- Chat was not built.

### Phase 3 — AI audit and proposal (no AI service called)
- Existing backend AI scaffolding is present, but AI_ENABLED defaults to false and the AI feature is Tier 3 gated. The React result-entry screen has no Suggest comment button. No Gemini request was made and no key was requested or added.
- The existing backend route is only a partial match: it produces one draft, does not include attendance or trait ratings, has no outgoing personal-data detector, no small cache and no per-school daily cap. Existing limits include a monthly school cap and global rate limits.
- The current prompt uses education level, class label, academic year, term, language/tone, subject averages and generated strengths/improvement areas. Student ID is used for an internal database lookup and is not part of the prompt. The ai_usage_events usage record does not include a student ID, but ai_comment_drafts currently stores student_id, class_id and draft text. This needs a privacy decision before enabling the feature.
- The AI approval path previously deleted QR tokens. Phase 0 corrected it to call the shared revocation function, preserving old tokens as Outdated.
- The free Gemini tier is not approved for student-linked academic data: Google's unpaid-service terms allow submitted content to be used to improve products and permit human review, and prohibit submitting personal/sensitive/confidential information. The terms also restrict applications directed to or likely to be accessed by under-18s. Nigeria is listed as a supported region. Exact project RPM/TPM/RPD limits must be checked in AI Studio; they are not one fixed public quota.
- No AI feature was built or enabled. Legal review is required before any provider call.

### Phase 2/3 approval boundary
- Parent-school chat and all AI features remain unbuilt and disabled.
- Wait for the owner's approval before implementing either feature.

## Final verification record — 30 December 2026
- Backend code/deployment commit verified: 5c79d8db7cd6bc7b3e7e5c6c0bb46e12b0f3d4ee. Backend CI and Cloudflare dev Worker deployment both passed.
- Frontend dev HEAD at this record: 30ee7a20f613078c1a788421d27bb2c60357cd1e. Frontend CI and the Render React static-site deployment are being verified for this final documentation commit; the preceding frontend commit bfe623c1206effebb7f770b0246bf09d44654759 passed CI and was live on Render.
- The Durable Object SQLite/WebSocket Hibernation smoke test passed in the Cloudflare deployment workflow on commit 9fe7c635155cdcff9f9686ab5065a3d5eb275b01. The temporary public probe path and workflow smoke step were removed afterward; the SQLite test class and binding remain on the existing Worker.
- No paid plan, payment method, card, new Worker, Neon database or package dependency was enabled. The only SQLite storage created was the one Durable Object probe instance explicitly requested for the free-plan test.
- The old Render backend test service remains suspended and was not resumed or repointed. The active Render deployment in this workflow is the React static preview; the API runs on Cloudflare.
- Phase 2 chat and Phase 3 AI are reports only. Do not build either until the owner approves.


## 2026-12-30 — Parent-school chat CI correction

- Backend CI on commit `87df9ab820294e7a1a1cd0b20b3915781a3819e6` **failed**. The disposable PostgreSQL integration test found that `parentSchoolChat.js` was missing from its route matrix; the test then reached an un-applied chat migration and returned a 500.
- Added the chat migration to the disposable PostgreSQL migration sequence, added both chat tables to the tenant-table assertions, and added explicit parent, school-admin, teacher and platform-admin route identity checks.
- The route matrix correction is on `dev`; a fresh CI run is required to confirm the fix. Do not treat the earlier failed run as passed.


## 2026-12-30 — Approved parent-school chat stages 1–4 and local comment support

This section supersedes the earlier "chat was not built" / "wait for approval" status above.

- Stage 1: tenant-scoped chat conversations/messages, Tier 2 `parent_school_chat` entitlement, route authorization matrix and no direct DELETE grants.
- Stage 2: API-backed parent and staff chat screens are implemented.
- Stage 3: the existing Worker and existing Durable Object class are reused as a school-named relay. Two-minute signed tokens are issued after school entitlement and conversation access checks. Neon persists messages before relay broadcast. The UI reconnects, deduplicates by message ID and polls every 20 seconds without a socket / every 30 seconds as a visible-tab safety net; polling stops while hidden.
- Stage 4: report submission, audited school-office report review, parent/staff block and unblock, quiet-hours preferences, unread counts/read markers, and a daily 03:00 UTC cleanup function for expired messages. Reported message text is snapshotted so the 90-day message cleanup does not erase report evidence.
- Chat routes are included in the authorization matrix, including explicit admin-only report queue/review probes. Platform callers are rejected before report/preference body validation.
- Local comment bank support exposes school grading bands in report data; no AI provider is used and no student data is sent to an external service.
- Latest backend CI on commit `8193de6e` passed: JavaScript validation, Worker bundle validation and disposable PostgreSQL tenant/migration integration all passed. Cloudflare dev deployment on `8193de6e` succeeded.
- Live parent/teacher/office/other-class end-to-end exchange has not yet been performed. Quiet-hours preferences are stored, but this chat currently has no push/browser notification channel to suppress.
- No new Worker, database, paid service or package dependency was added. No main branch was touched.


## 2026-12-31 — Parent Portal and Admin Parents audit / route foundation

- Phase A source inventories are recorded in docs/PARENT_PORTAL_AUDIT.md in both repositories. The audit found the Parent Dashboard still imports mock parent/school/notification data; child detail, results, attendance, notices, fees placeholder, account and school-information pages are absent; and the admin Parents area contains only the parent-link request queue.
- Phase B route foundation: parent routes now require a parent session; staff/platform sessions are denied; unauthenticated users are sent through Parent sign-in with the original path/search/hash preserved. Expired parent sessions are cleared and the portal guard returns to sign-in with a clear message.
- School workspace no longer returns a blank render for a missing session; it redirects to sign-in with the requested location. Platform identities are denied from the school workspace.
- Admin parent link-request route is explicitly guarded in the React app for school administrators. A shared 404 page and retryable React error boundary are in place.
- Backend parent-school-link requests now have a five-per-hour local IP limiter and reuse the existing Cloudflare parent-login rate-limit binding under a separate key prefix; no new binding or service was added.
- A parent link request may refresh an existing pending request, but cannot reset an approved or rejected decision. Such attempts return 409 and require the future explicit unlink workflow.
- School approval/decline now writes an activity_logs entry. The route permission matrix has a Parent Portal route inventory section.
- Backend CI passed on 9c0ed888; Cloudflare dev Worker deployment passed on 9c0ed888. Frontend CI on 6a44433a is being verified; Render deployment status is pending verification.
- No parent/student test records or database changes were made. No external service calls, paid services, new Workers, databases or dependencies were added.

### Open product questions — keep working on independent tasks

1. The current school_memberships role constraint permits school_admin, teacher and academic_coordinator only. There is no office_admin role. Confirm whether office staff should become a distinct role, and if so the exact parent-management permissions. Until decided, do not grant office access by guessing.
2. parent_accounts.status is global across schools, while the admin Parents area is school-scoped. Confirm whether “disable parent access” means suspend the global parent account (affects every school) or disable access only in the current school. Do not implement disable/enable until this is resolved.

### LATER

Automated SMS/WhatsApp alerts, fee collection/payments, student accounts, parent-to-parent chat, paid infrastructure, and platform-admin cross-school parent management outside existing platform tools.


## 31 December 2026 — Parent Portal and Admin Parents implementation continuation

- Phase A source audits are recorded in `docs/PARENT_PORTAL_AUDIT.md` in both repositories. The React Parent Portal routes and page components now cover registration/verification/recovery, school linking and status, linked-child home, child results/attendance/notices/profile, fees placeholder, school information, account settings and chat entry points. Admin Parents includes school-scoped list/search/filter/pagination, detail/history, link/unlink, reset-email and verification-email actions, plus final approve/decline link-request handling. Teacher access is read-only and restricted to assigned-class parent contacts.
- Backend parent-link routes and admin reset/resend guards are school-scoped and represented in `docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md`. Pending, approved and rejected links cannot be silently reset; explicit unlink preserves the relationship record and audit history. Parent-visible child reads continue to require an approved link and published results.
- Fixed two over-broad test assertions without weakening behavior: the parent activity test now matches the actual school-scoped activity query, and the frontend test checks for an actual password input type rather than matching unrelated source text. Parent dashboard child-photo upload errors now pass through the friendly error sanitizer instead of displaying raw server messages.
- Backend CI run [53044326832](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53044326832) passed all three jobs on commit `359cb6fc04f4ab85b0e7f6dc66e2fb107f598917`. Cloudflare dev deployment run [53044326828](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53044326828) passed.
- Frontend CI run [53044547896](https://github.com/Umar-dahiru/My-school-frontend/actions/runs/53044547896) passed JavaScript validation, report/PDF tests and fixture rendering, 360px report-settings screenshots, and the React production build on commit `f216d4c87f0c4ddf21050bf9429635013e62bc0f`. Render React preview deployment `dep-dcrcup7nifrs73cp3d8g` is live on the same commit.
- No Neon migration was applied, no parent/student test records were created, and no email/provider call was made in this continuation.
- **Phase E is not complete.** A live authenticated phone-width browser crawl, screenshots of every Parent Portal/Admin Parents page, browser-console review, direct-refresh/back/forward checks and the full parent/teacher/school-admin/foreign-school identity matrix still need evidence. CI and deployment success are not substitutes for those checks.
- Open decisions remain unchanged: the schema has no `office_admin` role; `parent_accounts.status` is global across schools; and the parent-uploaded student-photo school setting is not defined separately. Do not invent permissions or alter these semantics. Do not apply migrations to Neon `main`; confirm the actual dev branch before any migration.


## 31 December 2026 — Active development database schema reconciliation

- Confirmed the existing Cloudflare dev Worker `nextech-sms-api` uses Hyperdrive `nextech-sms-postgres` to reach the sole current development database, Neon project `Nextech SMS Cloudflare`, database `nextech_sms`. Neon calls its default branch `main`; this is the Worker’s development backing database, not the Git `main` branch. This follows `AGENTS.md`: the project is still development-only, the current data is test data, and no separate production/dev database is to be created.
- No Neon branch, database, Worker, paid service or dependency was created. The existing dev database was reconciled with the already-approved additive migrations: `20261230_parent_school_chat_stage4.sql`, `20261231_parent_last_sign_in.sql`, and `20261231_parent_email_change.sql`.
- The three migrations were applied together in one transaction. Verification found all five chat tables, both read-marker columns, the parent last-sign-in column, both email-change columns, the three forced tenant-RLS policies, and `cleanup_parent_school_chat_expired()`.
- The cleanup function was invoked after checking there were no expired messages; it returned `0`. Before migration, chat message count and expired-message count were both zero. After migration, conversations/messages/blocks/reports/preferences remain empty. Database size is approximately 15 MB.
- The parent route inventory contains 46 route declarations across parent auth, parent links and parent-school chat; each route path is represented in the role/authorization matrix. This is route-inventory coverage, not a substitute for the remaining live identity/tenant tests.
- Backend CI run [53048677970](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53048677970) passed all three jobs on commit `ccd3827edb6592addfce44cf97ece1db3c37b1f5`, including the disposable PostgreSQL migration/tenant integration and Worker bundle validation. Cloudflare dev deployment run [53048677967](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53048677967) passed deployment and the deployed database-readiness smoke test.
- A follow-up additive migration, `20261231_parent_school_chat_revoke_worker_delete.sql`, removes direct `DELETE` from `nextech_worker` on all five chat tables. A live role-scoped SQL check confirmed the Worker can SELECT/INSERT/UPDATE, cannot DELETE, and can execute the 90-day cleanup function; the function returned `0`. `nextech_api` remains the database-owner role and was not changed; the deployed Worker uses `nextech_worker`.
- **Phase E remains open** until authenticated parent/admin browser checks, Render route-refresh checks, console review, and the full role/tenant matrix have evidence.


## 31 December 2026 — Subscription renewal and expiry implementation

- Phase A audit is recorded in docs/SUBSCRIPTION_AUDIT.md. It found the current dev database rates were ₦150/₦300/₦500 per student; the owner brief specifies ₦200/₦400/₦600. The new additive migration changes future catalogue prices only and leaves existing quote/subscription snapshots untouched.
- Implemented a central Africa/Lagos date-derived lifecycle resolver, full-access 14-day grace, 7-day due-soon state, read-only safe reads, stable HTTP 402 codes, role-specific blocked-action messages, Tier 2/3 pause behavior, and parent published-result/QR verification preservation.
- Added additive renewal schema for invoice numbers/references/due dates, receipt numbers, one-time trial extension, scheduled plan changes, manual suspension, and tenant-scoped school notifications. No school records, photos or QR tokens are deleted.
- Added school Billing APIs and UI, bank/WhatsApp settings block, payment submission (waiting for confirmation only), Platform Admin billing APIs/UI, payment confirmation/receipt/notification/audit workflow, and lifecycle reminder service on the existing daily Worker cron.
- Added controllable-clock lifecycle boundary tests, route-level 402/read-only tests, reminder-boundary tests, and Platform Admin-only payment-confirmation tests. Disposable PostgreSQL migration integration now includes the new schema and notification RLS table.
- **Not yet complete:** run backend/frontend CI, apply and verify the additive migration on the existing development Worker database, deploy only dev, verify live database readiness, and capture the requested 360px screenshots. Authenticated end-to-end browser checks and foreign-school guessed-ID checks remain required before Phase F can be marked passed.


## 31 December 2026 — Subscription renewal and expiry verification

- The approved additive migration `20261231_subscription_renewal_lifecycle.sql` is applied to the existing development Worker database (Neon project `Nextech SMS Cloudflare`, database `nextech_sms`, branch label `main`). No new branch/database was created and Git `main` was not touched.
- Verified current catalogue prices/minimum invoices: Tier 1 ₦200 / ₦30,000; Tier 2 ₦400 / ₦50,000; Tier 3 ₦600 / ₦75,000. Existing quote price snapshots were not rewritten. Current dev database has 5 quotes, 2 subscription rows, 0 invoices, 0 payments and 0 notices; size remains about 15 MB. No school/student/parent/payment test records were created.
- Verified `school_notifications` has forced tenant RLS. The active Worker role can read/insert/update but cannot directly delete notices. Existing chat retention cleanup remains separate; no school data, photos or QR tokens were deleted.
- Backend CI [53054566110](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53054566110) passed all three jobs: JavaScript/tests, disposable PostgreSQL migration + tenant/RLS/route authorization integration, and Worker bundle validation.
- Cloudflare development deployment [53054565115](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53054565115) passed, including the deployed database-readiness smoke test.
- Unit tests cover trial/active/due-soon/grace/read-only boundaries, Lagos midnight, late and early renewal periods, stable 402 write denials, safe read access, parent chat/photo pause behavior, reminder boundaries, cross-school guessed invoice/notification IDs, and Platform Admin-only payment confirmation.
- **Billing bank configuration:** the existing `nextech-sms-api` development Worker now has the four private `BILLING_*` bindings configured and read-back verified (bank details are intentionally not committed to this repository). The existing `src/config/billingSettings.js` reads these Worker variables. Before the first real school: run the manual test-school walkthrough; verify authenticated parent/admin browser flows and direct refresh; inspect the actual school export/print/download path. Do not confirm a real payment until bank transfer is independently verified.
- Email lifecycle reminders remain disabled. In-app notices run on the existing daily Worker cron. Online checkout and in-app proof upload remain in `PAID_LATER.md`.

## 2 January 2027 — Platform Admin redesign audit

- Phase A source audit is recorded in `docs/PLATFORM_ADMIN_AUDIT.md`. It inventories the existing platform-only backend routes, their access boundary, frontend call families, billing/subscription reuse rules, missing owner workflows and support-mode risks.
- Existing platform routes remain mounted behind `authenticate` and `platformAdminOnly`; no backend route, schema, Worker, database, dependency or existing record was changed for the redesign audit.
- The canonical subscription lifecycle and payment review endpoints remain authoritative. New UI work must call these endpoints rather than create duplicate billing logic.
- Remaining backend work depends on proving which existing routes/data support school notes, activity filtering/export, time-bounded pilot entitlements and scheduled platform announcements. Do not create tables or infrastructure without owner approval.

## 2 January 2027 — Payment confirmation RLS recovery and activation email

- Fixed the payment-confirmation notification write path by setting the verified payment's `app.tenant_id` inside the existing platform-admin transaction immediately before school-scoped notification access. The existing forced tenant RLS policy remains unchanged; no policy was relaxed and no migration was added.
- Payment confirmation now collects active school-admin email addresses and sends a branded NEXTECH SMS plan-activation email through the existing configured transactional email provider after the payment/subscription transaction commits. The message includes the school, tier, amount, academic period, active-through date and receipt number, with a blue NEXTECH lettermark/wordmark header.
- Email-provider errors are logged without rolling back a confirmed payment or returning a false payment failure. If email is not configured, the in-app school notification remains the fallback.
- Added regression tests for tenant-context ordering, school-admin email recipients, branded confirmation content and provider-failure isolation.
- The email uses the actual resolved subscription end date (including late-payment extension), not just the invoice's original closing date. Source commits on `dev`: `805c75e`, `f25e63f`, `9ef10cf` and `4386908`. CI results and deployment have not yet been verified; no deployment or database schema/policy change was made.


## 2 January 2027 — Parent Portal approved-link visibility fix

- Fixed the parent school-link query so approved parent/student relationships are not silently dropped by an inner subscription join when a school's latest subscription is read-only or administratively suspended.
- The query now loads the latest subscription regardless of lifecycle status and includes the administrator-suspension and tier-availability fields required by the existing visibility resolver. The resolver remains the authority for whether a school link should be shown; no parent/student access boundary was relaxed.
- Added regression coverage for links remaining visible during an administrator suspension and for links remaining hidden when no subscription exists. Existing grace/read-only and Tier 1 visibility tests remain intact.
- Source commits on dev: 3a6a04c and 89c7f8e. CI, Cloudflare deployment and authenticated parent browser verification are still pending; do not claim the live portal is fixed until those checks pass.


## 2 January 2027 — Parent Portal student and school detail recovery

- Follow-up audit found two additional causes of missing parent-visible records: approved-link/student queries used inner joins to `classes`, which hid otherwise valid linked students if their class association was absent or stale; and the approved-link subscription visibility check did not pass `adminSuspendedAt` into the existing lifecycle resolver.
- Changed those class joins to left joins so a valid approved student remains visible even when class metadata is unavailable. The parent result-period query also preserves assessment periods if a class row is missing. Parent school-link visibility now passes the administrator suspension timestamp into the lifecycle resolver and strips subscription-internal fields from the response.
- No parent authentication or approved-link ownership checks were relaxed. Parent student, results, attendance, notice, photo and school-contact endpoints continue to require the approved parent/student/school relationship.
- Source commits on dev: `3a6a04c`, `89c7f8e`, and `9acb4a8` (latest). Backend CI run `53305832365` passed all three jobs, including JavaScript tests, disposable PostgreSQL migration/tenant integration, and Worker bundle validation. Cloudflare dev deployment run `53305832357` passed, including deployed database-readiness smoke test.
- Remaining verification: authenticated parent browser walkthrough against the deployed dev API, confirming the approved development student appears on the dashboard, child profile, school information/contact page, and available result/attendance/notice tabs. No production student data was modified.


## 2 January 2027 — Opt-in Parent Portal school directory

- Added additive migration `sql/migrations/20270102_public_school_directory.sql`; `schools.public_directory_enabled` defaults to false, so existing schools are not listed without explicit school-admin opt-in.
- Added rate-limited `GET /api/auth/public-schools?search=...`, returning only active opted-in school name, short name, school code and configured address. Student, parent, guardian-contact and academic data are not part of this response.
- Added `publicDirectoryEnabled` to the school-admin settings read/write contract. The setting updates the existing `schools` row; no new database, Worker, dependency or paid service was introduced.
- Added the migration to the disposable PostgreSQL tenant integration sequence. Rehearsed it on a temporary Neon branch, verified the non-null boolean/default-false column, and applied it to the existing dev database (`Nextech SMS Cloudflare` / `nextech_sms`). Dev DB verification found 2 active schools and 0 publicly listed schools. Backend CI, Worker deployment and authenticated browser verification are pending.

## 2027-01-02 — Parent school data and school-office chat reliability

- Changed the parent-school chat conversation-start query to use a left join for class metadata. A parent can now start a school-office conversation for an approved child even when the student has no current class assignment; teacher conversations still require an assigned class teacher.
- Added a regression assertion for the no-class school-office path.
- Verified the current dev database contains one approved parent-child link, an active school, an active Tier 3 subscription, and existing student/class records. A read-only check under the nextech_worker role confirmed the approved link, student and class are visible when tenant context is established. No student or parent records were changed.
- Current dev chat data has zero conversations and zero unexpired messages. This is not proof of a send failure; it means an authenticated parent-to-office send/receive walkthrough is still required.
- Backend CI run `53309439438` passed JavaScript validation/tests, disposable PostgreSQL tenant migration integration and Worker bundle validation on the documentation-updated `dev` head. Cloudflare dev deployment run `53309439542` passed validation, deployment and deployed database-readiness smoke test. The parent-school chat code change itself is included in the deployed `dev` head.
- Full authenticated parent, assigned-teacher, school-office and cross-school chat verification remains outstanding. Do not claim end-to-end completion until those flows pass.
