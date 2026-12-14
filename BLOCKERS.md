# Nextech SMS MVP Blockers

## Open blockers

### BL-001 — Private payment-proof object storage
- **Impact:** The required `POST /api/payments` proof-upload flow cannot be implemented safely yet.
- **Evidence:** The last inspected Cloudflare Worker architecture exposes Hyperdrive but no R2 bucket binding. Existing attachment helpers do not establish a reusable private object-storage service for payment evidence.
- **Safe path:** Configure a private R2 bucket, Worker binding, upload size/MIME/extension validation, UUID object keys, tenant-scoped access authorization, safe content-disposition/cache headers, and lifecycle/retention policy. Then implement upload and payment submission.
- **Current mitigation:** Tier catalogue and quote APIs can proceed. No payment upload endpoint is exposed.
- **Production changes:** None.

### BL-002 — Existing staff identity cardinality conflicts with new one-school rule
- **Impact:** Existing global identities can have school memberships in multiple schools, while the new specification says each staff member belongs to exactly one school and can hold multiple roles.
- **Evidence:** Current `school_memberships` has a unique (school_id, user_id) row with one `role`; the architecture intentionally supports one global user identity across multiple school memberships.
- **Safe path:** Preserve all existing identity and membership IDs. Design additive role grants and a compatibility policy for existing multi-school memberships before enforcing the one-school rule for new staff. Do not split/delete identities as part of an automatic migration.
- **Production changes:** None.

## Resolved
- None.
