# Nextech SMS Changelog

## 2026-12-19 — Tier 1 cumulative results and dependency hardening
- Corrected cumulative broadsheet handling so missing assessment rows and SQL NULL totals remain missing, while genuine zero scores remain valid.
- Added regression coverage for missing, NULL, zero, numeric and invalid cumulative scores.
- Upgraded Zod to 4.6.7 and patched affected transitive dependencies; removed the vulnerable nodemon/minimatch development dependency chain.
- Added a mandatory CI dependency audit gate for moderate-or-higher npm vulnerabilities.
- Verified 236 unit/API tests, PostgreSQL tenant migration/RLS integration, JavaScript syntax, Worker bundle validation and zero npm audit vulnerabilities.
- Merged in backend PR #63. Production Worker deployment is triggered separately.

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

## 2026-12-14 — Subscription and retired-SMS corrections
- Aligned Parent Portal school-link visibility with the shared subscription resolver, preserving read-only access during valid grace periods.
- Corrected Tier 1 trial entitlement resolution so trial status does not implicitly elevate the tier.
- Changed legacy announcement resend and mixed-channel announcement SMS requests to return HTTP 410 before any SMS queue/provider work.
- Added regression tests; all three jobs passed in backend CI run `49393063328`.

## 2026-12-15 — Term-start enrollment billing safeguards
- Added append-only student enrollment history and school baseline dates, including database-triggered insert, status/admission-date update and deletion events.
- Added tenant RLS and least-privilege application grants for enrollment history and billing snapshots.
- Added Platform Admin APIs for approving/listing immutable exact-term enrollment snapshots for periods before the history baseline; approvals are audited.
- Billing quotes now reconstruct active enrollment at Africa/Lagos term-start midnight, require approved snapshots for pre-baseline terms, and fail closed when evidence is missing. Snapshot approval also requires a server-validated official-register attestation and a term date matching Report Settings.
- Quote records now retain the enrollment source and approved snapshot reference.
- Added unit/API tests and disposable PostgreSQL historical-status/RLS coverage. Backend CI run `49460241139` passed all three jobs with 195 JavaScript/API tests; frontend CI runs `49460115851`, `49460115894` and `49460115767` passed, including the React production build.
- No production database migration, deployment or PR merge performed.

## 2026-12-19 — Production deployment trigger
- Trigger production Cloudflare Worker release for the Tier 1 hardening merge; no application code or database schema changes in this trigger commit.
