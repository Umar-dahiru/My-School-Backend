# Nextech SMS MVP Blockers

## Open blockers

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

### BL-004 — Fresh CI verification is pending after onboarding RLS-context correction
- **Impact:** PR #28 cannot be considered merge-ready while the latest head has no verified green CI.
- **Evidence:** Run 49372439293 passed syntax/tests and Worker dry-run. PostgreSQL migration/RLS setup, Tier 1 access and cross-tenant student isolation all passed. The school-application approval test then failed because platform provisioning had set `app.platform_auth` but had not also set the newly created tenant's `app.tenant_id` before inserting into RLS-protected `settings`. The onboarding transaction now establishes both contexts before tenant-owned inserts; this correction is not yet verified by a fresh CI run.
- **Safe path:** Obtain a fresh run for the latest PR head, inspect full job logs, and fix every failure. Do not merge or deploy based only on the source correction.
- **Production changes:** None.

## Resolved
- Duplicated imports/module source in `src/routes/platform.js` was removed from the Phase 1 branch.
- Quote student-count SQL no longer references the nonexistent `students.created_at` column.
- The application role now has explicit table privileges for tier/subscription/quote/payment tables; RLS remains enabled and forced.
- Platform school onboarding now sets the new tenant ID inside the existing platform transaction before writing tenant-owned rows.
- Test tenants created after the migration now receive the same default Tier 2 trial used by school onboarding.
