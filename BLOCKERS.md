> **Reconciliation update — 15 December 2026**
>
> Backend PR #27/#28/#29 are merged into backend `main`; frontend PR #28/#29 are merged into frontend `main`. Frontend PR #28 delivered the three-tier subscription UI. Vercel checks on frontend `main` currently report deployment rate limiting for all five configured projects, so production deployment remains unconfirmed. Older statements below that describe these PRs as open, draft, or unmerged are historical checkpoints and are superseded by this update.
>
> The current open release blockers are private payment-proof storage/submission/review (R2 not configured), staff identity/role compatibility, mounted-app authorization and browser E2E, representative historical enrollment-count validation, production migration rehearsal/backup-restore verification, and full subscription lifecycle/renewal handling. BL-006 and BL-007 remain resolved. BL-003's enrollment-history implementation is now merged, but validation of historical counts against approved school registers remains outstanding. BL-005 records a historical phase-sequencing deviation; it is not a current PR state.
>
> No production Neon migration or Cloudflare deployment was performed by the backend merge. See `docs/NEXTECH_SMS_DOCUMENTATION_RECONCILIATION.md` for the authoritative status.

---

# Nextech SMS MVP Blockers

## Open blockers

### BL-008 — Parent token isolation on generic account settings (fix implemented; verification pending)
- **Impact:** Parent Portal JWTs were accepted by generic `/api/auth/profile`, `/api/auth/language`, and `/api/auth/change-password` handlers even though those handlers operate on the school/platform `users` table rather than `parent_accounts`.
- **Correction:** Added a non-parent account guard to all three handlers and focused regression tests. School-member and Platform Admin account settings remain allowed.
- **Verification:** CI has not yet reported for the new head; keep this item open until the test suite passes.
- **Production changes:** None.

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


### BL-004 — Mounted-app authorization review and browser E2E
- **Impact:** Green CI does not prove the full Express mount order, role matrix, tier gates, or browser billing flows are correct; PR #28 is not merge-ready.
- **Evidence:** Latest backend PR-head CI run 49460241139 passed all three jobs, including 194 database-independent tests, disposable PostgreSQL migration/RLS integration and Cloudflare Worker bundle validation. Frontend enrollment-snapshot UI passed CI runs 49460115851, 49460115894 and 49460115767, including the React production build. Existing tier tests exercise middleware in isolation, not every route mounted in the real app. No production database or deployment was touched.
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


### BL-003 — RESOLVED: Historical enrollment at term start
- **Impact:** Existing terms that began before the enrollment-history baseline cannot be reconstructed from current student records. Accurate billing requires an independently verified count.
- **Implemented on the feature branch:** Added append-only student enrollment events, per-school baseline dates, database triggers for student insert/status-or-admission-date changes/deletion, forced tenant RLS, and Platform Admin API endpoints to approve/list exact-term enrollment snapshots. Quotes now use event history for term starts after the baseline and require an exact matching approved snapshot for terms on or before it. The quote stores the enrollment source and snapshot ID. The term boundary uses Africa/Lagos midnight.
- **Safety:** The migration backfills a baseline state only; it does not claim to reconstruct earlier terms. Snapshot approvals are immutable through application roles, require a rationale, are actor/timestamp stamped and emit a platform audit event. Duplicate or unnecessary snapshots are rejected. Quotes fail closed with HTTP 409 if no valid source exists.
- **Status:** Implemented and verified on backend feature branch. Backend CI run `49460241139` passed all three jobs: 195 JavaScript/API tests, disposable PostgreSQL migration/RLS integration, and Cloudflare Worker bundle validation. The Platform Admin snapshot UI passed frontend CI runs `49460115851`, `49460115894` and `49460115767`, including the React production build.
- **Remaining release gate:** Validate representative school counts and term dates against an approved, protected production-data copy before applying the additive migration. No production data has been changed.
- **Production changes:** None. Migration is staged only; no production database has been modified.

