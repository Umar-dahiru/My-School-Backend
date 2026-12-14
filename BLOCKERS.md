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

### BL-004 — Initial CI passed; full authorization review remains
- **Impact:** CI is green, but PR #28 is not merge-ready until route-by-route role and tenant authorization review is complete.
- **Evidence:** Run 49373046480 passed syntax/tests, disposable PostgreSQL migration/RLS integration, and Worker dry-run. New school approval and default Tier 2 trial creation passed in the disposable database. No production database or deployment was touched.
- **Safe path:** Complete the remaining route inventory, add tests for tier-specific access and subscription transitions, and keep payment-proof upload blocked until private R2 is configured.
- **Production changes:** None.

## Resolved
- Duplicated imports/module source in `src/routes/platform.js` was removed from the Phase 1 branch.
- Quote student-count SQL no longer references the nonexistent `students.created_at` column.
- The application role now has explicit table privileges for tier/subscription/quote/payment tables; RLS remains enabled and forced.
- Platform school onboarding now sets the new tenant ID inside the existing platform transaction before writing tenant-owned rows.
- The school approval flow passed in disposable PostgreSQL; test-role cleanup now revokes the grants added for tier billing.
- Test tenants created after the migration now receive the same default Tier 2 trial used by school onboarding.
