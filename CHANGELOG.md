# Nextech SMS Changelog

## 2026-12-14 — MVP audit and Phase 1 billing foundation
- Added cross-repository MVP baseline audit in `AUDIT.md`.
- Added progress, decisions, blockers and security tracking files.
- Added staged additive three-tier billing schema with Tier 1/2 available, Tier 3 unavailable, and 14-day Tier 2 trial backfill for active schools without a current subscription.
- Added integer-kobo quote calculator, school tier catalogue endpoint and server-calculated quote endpoint.
- Added Platform Admin tier read/update endpoints with audit logging and Tier 3 activation protection.
- Added disposable PostgreSQL migration harness assertions and tier billing API/unit tests.
- No production database migration, source deployment, or Vercel deployment performed.
