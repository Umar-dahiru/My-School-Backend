# Nextech SMS MVP Progress

**STATUS: IN_PROGRESS**

## Current phase
Phase 1 — Foundation (three-tier billing).

## Completed
- [x] Created the cross-repository Phase 0 baseline audit in `AUDIT.md`.
- [x] Committed the audit on `feat/mvp-audit` (commit `df37a84`) and opened draft PR #27.
- [x] Confirmed the current main branch uses ten optional per-term feature entitlements; the requested three-tier per-student billing model is not implemented.
- [x] Added an additive staged migration for tiers, school subscriptions, billing quotes, and payments.
- [x] Added the server-side integer-kobo quote calculator and school tier-list / quote API.
- [x] Added Platform Admin tier catalogue read and audited price/availability update endpoints.
- [x] Added disposable PostgreSQL migration harness coverage for tier seeds, RLS tables, and the default trial backfill.
- [x] Added API/unit tests for quote calculation, tenant-derived student counts, strict request validation, Tier 3 unavailability, and Platform Admin Tier 3 protection.

## In progress
- [ ] Run backend CI on the Phase 1 pull request and fix any failures.
- [ ] Complete tier subscription/state middleware and route-level tier mapping.
- [ ] Implement payment proof storage and payment submission/review workflow.
- [ ] Replace optional-module entitlement gates with Tier 1/Tier 2 entitlement mapping without revoking existing access.
- [ ] Add subscription history, grace/read-only and ended/restricted handling.

## Verified limitations
- Payment proof upload is blocked pending private object storage (Cloudflare R2 binding and access policy are not currently configured on the Worker).
- The current production database has not been migrated. All new SQL remains staged.
- No code has been deployed to production.
- Full browser E2E and exhaustive endpoint security review remain outstanding.

## Next action
Open/update the Phase 1 PR, run CI including disposable PostgreSQL migration/RLS tests, and address failures before merging.
