# Nextech SMS Changelog

## 2026-12-14 — MVP audit and Phase 1 billing foundation
- Added cross-repository MVP baseline audit in `AUDIT.md`.
- Added progress, decisions, blockers and security tracking files.
- Added staged additive three-tier billing schema with Tier 1/2 available, Tier 3 unavailable, and 14-day Tier 2 trial backfill for active schools without a current subscription.
- Added integer-kobo quote calculator, school tier catalogue endpoint and server-calculated quote endpoint.
- Added Platform Admin tier read/update endpoints with audit logging and Tier 3 activation protection.
- Added disposable PostgreSQL migration harness assertions and tier billing API/unit tests.
- Added public three-tier pricing catalogue and retired public legacy feature pricing.
- Retired school-side and Platform Admin legacy feature ordering/payment-review APIs with HTTP 410; historical billing tables and records remain intact.
- Disabled SMS APIs and announcement SMS delivery with HTTP 410; removed SMS centre and controls from the React school UI.
- Gated school analytics and custom result/document configuration as Tier 3/Coming soon.
- Added current subscription and subscription-history endpoints plus React school subscription and Platform Admin pricing screens.
- No production database migration, source deployment, or Vercel deployment performed.
