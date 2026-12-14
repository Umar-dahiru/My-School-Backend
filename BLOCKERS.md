# Nextech SMS MVP Blockers

## Open blockers

### BL-000 — Payment-proof storage and submission workflow
- **Impact:** Payment proof upload, payment submission, Platform Admin review and subscription activation are not complete.
- **Evidence:** The current Cloudflare Worker has no private R2 bucket binding. No payment upload or review endpoint is exposed, and the frontend intentionally does not offer a payment submission button.
- **Safe path:** Approve/configure a private R2 bucket and Worker binding with strict MIME/content/size validation, tenant-scoped reads, object-key isolation, retention and audit policy; then implement submission/review/activation and E2E tests.
- **Production changes:** None.

### BL-001 — Private payment-proof object storage
- **Impact:** The required payment-proof upload and submission/review workflow cannot be implemented safely yet.
- **Evidence:** The last inspected Cloudflare Worker architecture exposes Hyperdrive but no R2 bucket binding. Existing attachment helpers do not establish a reusable private object-storage service for payment evidence.
- **Safe path:** Configure a private R2 bucket, Worker binding, upload size/MIME/extension/content validation, UUID object keys, tenant-scoped access authorization, safe content-disposition/cache headers, and lifecycle/retention policy. Then implement upload and payment submission.
- **Current mitigation:** Tier catalogue and quote APIs can proceed. No payment-proof upload endpoint is exposed.
- **Production changes:** None.

### BL-002 — Existing staff identity cardinality conflicts with the new one-school rule
- **Impact:** Existing global identities can have school memberships in multiple schools, while the new specification says each staff member belongs to exactly one school and can hold multiple roles.
- **Evidence:** Current `school_memberships` has one role per (school_id, user_id); the existing architecture intentionally supports one global user identity across multiple school memberships.
- **Safe path:** Preserve all existing identity and membership IDs. Design additive role grants and a compatibility policy for existing multi-school memberships before enforcing the one-school rule for new staff. Do not split/delete identities as part of an automatic migration.
- **Production changes:** None.

### BL-003 — Historical enrollment at term start is not fully reconstructable
- **Impact:** Exact enrolled-student counts at a past term-start date cannot be proven for records without an admission date.
- **Evidence:** The student schema contains `status` and nullable `admission_date`, but no student `created_at` column or enrollment-status history table. The quote query therefore counts active students whose admission date is on/before term start and treats a null admission date as pre-term enrollment.
- **Safe path:** Validate null-admission records and school data quality before invoicing. For future terms, persist a term-start enrollment snapshot or add an auditable enrollment history model. Do not infer historical student status from today's status without documenting the limitation.
- **Production changes:** None.

### BL-004 — Mounted-app authorization review and browser E2E
- **Impact:** Green CI does not prove the full Express mount order, role matrix, tier gates, or browser billing flows are correct; PR #28 is not merge-ready.
- **Evidence:** Backend-head CI run 49377857406 passed. Frontend-head CI runs 49377156173 (React build), 49377156168 (static checks), and 49377156272 (grading syntax) passed. Existing tier tests exercise middleware in isolation, not every route mounted in the real app. No production database or deployment was touched.
- **Safe path:** Add mounted-app tests for public/auth/platform/parent/billing/school routes, test every changed endpoint by school role and tier, and run browser E2E for quote, tier denial, subscription history and Platform Admin price changes.
- **Production changes:** None.

## Resolved
- Duplicated imports/module source in `src/routes/platform.js` was removed from the Phase 1 branch.
- Quote student-count SQL no longer references the nonexistent `students.created_at` column.
- The application role now has explicit table privileges for tier/subscription/quote/payment tables; RLS remains enabled and forced.
- Platform school onboarding now sets the new tenant ID inside the existing platform transaction before writing tenant-owned rows.
- The school approval flow passed in disposable PostgreSQL; test-role cleanup now revokes the grants added for tier billing.
- Test tenants created after the migration now receive the same default Tier 2 trial used by school onboarding.


### BL-005 — Phase-gate sequencing deviation
- **Impact:** The required Phase 0 audit was not reviewed and accepted before Phase 1 implementation began. This weakens the intended control over scope and change safety.
- **Evidence:** Audit PR #27 was opened at 18:13 UTC and backend implementation PR #28 at 18:18 UTC on 14 December 2026. Audit PR #27 remains draft/unmerged; its addendum records the deviation.
- **Safe path:** Keep audit and implementation PRs draft. Complete review and disposition of the audit findings, then explicitly accept the baseline before merging implementation. Reconcile the audit's current-main inventory with the feature-branch changes and do not represent Phase 0 as accepted.
- **Production changes:** None.


### BL-006 — RESOLVED: Parent portal read access during grace
**Status:** Fixed in commit `eac1e282`; regression tests passed in backend CI run `49393063328`.
- **Impact:** Parents may lose access to already-linked school/student information during the configured read-only grace period.
- **Evidence:** The parent school-link listing query permits rows when the stored status is `grace` and `grace_ends_at` is in the future, or when status is `active` and `ends_at` is null/future. The shared subscription resolver also interprets an `active` record whose `ends_at` has passed but whose `grace_ends_at` remains in the future as `grace`. The listing query does not mirror that transition rule, so it can exclude valid grace-period reads before a separate status update occurs.
- **Safe path:** Align the parent listing predicate with the shared subscription resolver and add regression tests for active-but-expired-with-future-grace, explicit grace, ended, and Tier 1 states. Keep parent link creation/updates blocked during grace.
- **Production changes:** None.


### BL-007 — RESOLVED: Legacy announcement SMS send returns HTTP 410
**Status:** Fixed in commits `c57e814e` and `27fbda1a`; regression tests passed in backend CI run `49393063328`.
- **Impact:** Existing announcements with `sms_requested = true` do not receive the promised HTTP 410 retirement response when an admin calls the shared `POST /api/announcements/:id/send` endpoint.
- **Evidence:** The announcement creation route rejects new SMS requests with HTTP 410, and the dedicated SMS routes use the SMS feature gate. However, the shared send route in `src/routes/messaging.js` checks `hasActiveFeature(SMS_MESSAGING)` first and returns HTTP 403 when false. The tier map intentionally marks SMS unavailable, so this branch is reached for legacy SMS announcements.
- **Safe path:** Change the shared send route to return HTTP 410 whenever the stored announcement requests SMS, before any queue/provider call. Add a regression test proving no SMS job is queued and no provider is called. Preserve historical announcement and delivery records.
- **Production changes:** None.


## Implemented fixes awaiting CI verification — 14 December 2026
- BL-006: parent school-link visibility now uses the shared subscription-state resolver, so an expired active term with a future grace deadline remains visible read-only; the response strips internal subscription fields. Added regression tests for grace, ended and Tier 1 trial cases.
- BL-007: legacy `POST /api/announcements/:id/send` now returns HTTP 410 for stored SMS requests before checking email entitlement or invoking any queue/provider path. Mixed new announcement channel requests also prioritize the SMS retirement response. Added regression tests.
- The fixes are committed on `feat/three-tier-billing-foundation`; they are not considered resolved until the latest PR-head CI passes.

- Backend CI run `49393063328` passed all three jobs after the BL-006/BL-007 fixes. The blockers are closed; the broader release gates listed above remain open.
