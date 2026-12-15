> **Current status — 15 December 2026**
>
> **Phase 1 three-tier billing foundation is merged into backend `main`.** Audit PR #27 merged as `bc91da9387dd1e13c8dac666e38314024872d509`; billing PR #28 merged as `3047e67022f6db7a046a53b1d93b6ec2f82fda91`. The older progress entries below preserve the implementation chronology; references to these PRs as unmerged or draft are historical and no longer current.
>
> **Not production-ready:** the additive SQL migrations remain staged and have not been applied to production Neon; payment-proof R2 storage and payment review are not implemented; mounted-app authorization tests and browser E2E remain open; historical enrollment counts require validation; subscription renewal/grace/ended lifecycle coverage remains incomplete. Backend CI passed on the billing merge commit, while the Cloudflare deploy workflow was skipped. Frontend PR #28 (three-tier subscription UI) and frontend documentation PR #29 are merged into frontend `main`. Render static site `Nextech Testing React` tracks frontend `main`, publishes `react-app/dist`, and has a successful live deploy for commit `1b325e20bf36b6477013664be2d866f887da983a`. It is the active testing host; production cutover remains unconfirmed.
>
> Use `docs/NEXTECH_SMS_DOCUMENTATION_RECONCILIATION.md` as the current cross-repository release snapshot. Entries below are retained as dated engineering history.

---

# Nextech SMS MVP Progress

**STATUS: IN_PROGRESS — Phase 1 foundation is under verification; not production-ready.**

## Current phase
Phase 1 — three-tier billing foundation and entitlement transition.

## Completed on the feature branch
- [x] Cross-repository Phase 0 baseline audit added in `AUDIT.md` and submitted as draft PR #27.
- [x] Confirmed the current main branch uses ten optional per-term feature entitlements; the three-tier per-student model was not previously implemented.
- [x] Added an additive staged schema for tiers, school subscriptions, quote snapshots and payment records; legacy feature billing tables remain intact.
- [x] Seeded Tier 1/2 prices and minimum invoices in integer kobo; Tier 3 is unavailable.
- [x] Added server-side quote calculation and school tier catalogue / quote APIs.
- [x] Added Platform Admin tier catalogue read and audited price/availability update endpoints.
- [x] Added school-admin endpoints for current subscription status and recent subscription history.
- [x] Added React school subscription, quote/history, Platform Admin tier pricing, public landing-page tier pricing and Tier 3 Coming soon screens in frontend PR #28; frontend CI run 49376925961 passed.
- [x] Removed school-facing SMS centre/navigation and announcement SMS controls; Tier 3 analytics and custom grading screens now show Coming soon.
- [x] Verified current subscription and history endpoints in the latest passing backend CI run (49393063328).
- [x] Added a public three-tier pricing catalogue for the landing page and retired the public per-feature pricing endpoint with HTTP 410.
- [x] Verified public tier catalogue reads with a restricted non-BYPASSRLS role and no tenant/platform context.
- [x] Disabled SMS in the MVP: dedicated SMS API and announcement SMS requests return HTTP 410.
- [x] Gated custom report layouts, signatures and development assessment settings as Tier 3; school analytics now displays Coming soon.
- [x] Disabled new custom grading configuration as Tier 3 while retaining previously saved school grading settings for compatibility.
- [x] Added a 14-day Tier 2 trial backfill for existing active schools without any prior school subscription.
- [x] Added transactional 14-day Tier 2 trial creation for newly provisioned and newly approved schools.
- [x] Added disposable PostgreSQL migration harness coverage and initial billing / subscription middleware tests.
- [x] Removed duplicated source content from `src/routes/platform.js` that caused a JavaScript parse failure.
- [x] Corrected the quote student-count query to use the actual student schema (which has no `created_at` column).
- [x] Disabled the legacy school-side optional-feature ordering API with HTTP 410 while retaining historical billing tables and records.
- [x] Disabled legacy Platform Admin feature catalogue and feature-payment review APIs with HTTP 410; historical order/payment records remain stored.
- [x] Gated school analytics routes as Tier 3 (HTTP 402 Coming soon).
- [x] Added least-privilege SQL grants for the application roles on the tier/subscription/quote/payment tables without granting BYPASSRLS.
- [x] Updated the disposable tenant fixtures to create their default Tier 2 trials and assert Tier 1 core access plus cross-tenant student isolation.
- [x] Corrected Platform Admin onboarding transactions to set both platform authorization and the new tenant RLS context before inserting school-owned records.
- [x] Corrected the disposable PostgreSQL harness cleanup to revoke the new table grants before dropping its temporary RLS probe role.
- [x] Added append-only student enrollment event history, per-school baselines, and database triggers for student admission/status changes and deletion.
- [x] Added forced tenant RLS and least-privilege application grants for enrollment baselines, events and approved billing snapshots.
- [x] Added Platform Admin APIs to approve and list immutable, exact-term enrollment snapshots with actor, timestamp, rationale and platform audit event.
- [x] Changed billing quotes to reconstruct enrollment at Africa/Lagos term-start midnight, use approved snapshots for pre-baseline terms, and fail closed with HTTP 409 when neither source is available.
- [x] Persisted the enrollment source and approved snapshot reference on each billing quote.
- [x] Added focused tests for history-backed quotes, missing/approved legacy snapshots, Platform Admin approval controls and historical status transitions.
- [x] Added the Platform Admin enrollment snapshot screen, school selector, approval rationale, mandatory official-register attestation and immutable approval history in the frontend branch.

## In progress
- [x] Latest backend PR-head CI run 49460241139 passed all three jobs: 195 database-independent JavaScript/API tests, disposable PostgreSQL tenant migration/RLS integration, and Cloudflare Worker bundle validation.
- [x] Initial route-level subscription middleware review completed; public auth/registration/platform paths remain before school subscription enforcement, and billing catalogue/quote paths are exempt.
- [x] Completed a second-pass static Express mount/role review for public auth, platform admin, school APIs, parent portal, billing, and representative Tier 2/Tier 3 routes. Found and fixed a parent-token boundary gap on generic account profile/language/password handlers; focused regression tests added.
- [ ] Add mounted-app tests for middleware ordering, parent/school/platform role separation, tenant isolation, subscription/tier enforcement and the new snapshot endpoints; browser E2E remains required.
- [ ] Validate representative historical counts and term dates against signed school registers on a protected production-data copy before production billing.
- [ ] Implement payment proof storage and payment submission/review after private R2 storage and access policy are configured.
- [ ] Implement subscription history, renewal, grace/read-only and ended/restricted transitions.
- [ ] Replace remaining optional-module gates with the tier map without revoking legitimate existing access.
- [x] Frontend subscription, quote/history, Platform Admin tier pricing, landing-page tier catalogue and historical enrollment snapshot approval workflows are implemented on the frontend branch; frontend CI runs 49460115851, 49460115894 and 49460115767 all passed, including the React production build.

## Verified limitations and release gates
- Payment proof upload is intentionally not exposed until private object storage is configured.
- The production database has not been migrated; all new SQL remains staged.
- No production Cloudflare or production Render deployment has been made for this branch; Render `Nextech Testing React` is a testing service.
- The earlier duplicated-import CI failure was corrected. Latest backend PR-head CI run 49460241139 is green; latest frontend PR-head CI runs 49460115851, 49460115894 and 49460115767 are green.
- Full browser E2E, exhaustive endpoint security review, migration rehearsal on a populated copy, backup/restore verification and deployment readiness remain outstanding.

## Authorization review checkpoint — 15 December 2026
- Reviewed `src/app.js`, `src/middleware/auth.js`, `src/middleware/tierAccess.js`, `src/routes/auth.js`, parent auth/link routes, billing, Platform Admin and representative Tier 2/Tier 3 route gates.
- Public authentication routes and Platform Admin routes are intentionally mounted before school membership enforcement; ordinary school APIs are protected by the shared authentication, membership, subscription and Tier 1 middleware chain.
- Fixed Parent Portal token access to generic school/platform user profile, language and password handlers by adding a non-parent account guard. Added focused regression coverage; CI result is pending.
- Remaining: mounted-app integration tests and full role-by-route matrix. This static review does not close BL-004.

## Next action
Re-run CI after documentation updates; then complete mounted-app authorization tests and address the remaining payment/renewal workflow gaps before considering merge.


## Audit governance checkpoint — 14 December 2026
- Audit PR #27 remains draft and unmerged. Its audit addendum now records that backend/frontend implementation PRs were opened before Phase 0 was reviewed or accepted; this is a documented sequencing deviation, not a completed phase gate.
- Backend PR #28 and frontend PR #28 remain draft and unmerged. No production database migration, Cloudflare deployment, or Vercel production deployment has occurred.
- Historical enrolment is now reconstructed from append-only events for terms after each school baseline; older terms require a Platform Admin-approved snapshot tied to the exact Report Settings term date. Production-data validation of representative counts remains a release gate.
- The subscription middleware tests still exercise the resolver in isolation. Static mount-order review is complete, but mounted Express tests are still required for auth/public/platform/parent/billing route order and role/tier enforcement. A Parent Portal token was also blocked from generic school-account profile/language/password handlers with a focused regression test.
- Subscription status and history endpoints are implemented, but payment submission/review, renewals, and complete subscription lifecycle automation remain outstanding.


## Latest backend corrections — 14 December 2026
- Reordered announcement channel validation so retired SMS requests return HTTP 410 before any email entitlement checks.
- Retired the legacy announcement resend path for records with `sms_requested = true`; it now rejects before queue/provider calls.
- Parent school-link visibility now delegates to `resolveSubscriptionAccess`, including active-term expiry into a still-valid grace period; internal subscription fields are removed from the response.
- Corrected the subscription resolver so a Tier 1 trial retains Tier 1 entitlements rather than being promoted to Tier 2 by the trial state.
- Added regression tests for the legacy SMS path, mixed-channel retirement, parent link visibility during grace, ended grace and Tier 1 trial boundaries. The latest follow-up verification is included in backend CI run `49460241139`.

- BL-006 (Parent Portal grace visibility) and BL-007 (legacy SMS resend retirement status) are closed following successful backend CI run `49393063328`.


## Historical enrollment billing implementation — 15 December 2026
- Added `20261215_nextech_enrollment_history.sql` as a staged additive migration. It does not delete or rewrite student records, existing billing records, or historical feature orders.
- Existing schools receive a baseline date and a baseline event for each currently known student. New schools receive a baseline through a database trigger; subsequent student changes are recorded by triggers.
- Billing history is reconstructed as of midnight at the start of the term in Africa/Lagos. Events later than that boundary do not change the count for that term.
- For terms on or before the baseline, a Platform Admin must approve a manual snapshot for the exact school/academic-year/term/start-date tuple. Approval is immutable through application roles and audited.
- The quote response and stored quote identify `event_history` or `approved_snapshot`; an unverified legacy term returns HTTP 409.
- Backend CI run 49460241139 passed all three jobs, including 194 JavaScript/API tests and disposable PostgreSQL migration/RLS integration. Frontend CI runs 49460115851, 49460115894 and 49460115767 passed, including the React production build. No production migration, deployment or PR merge has occurred.
