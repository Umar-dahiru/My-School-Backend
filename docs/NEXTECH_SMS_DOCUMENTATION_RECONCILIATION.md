# Nextech SMS — Documentation Reconciliation and Release Snapshot

**Snapshot date:** 15 December 2026  
**Scope:** Backend and frontend GitHub repositories, documentation, merge state and recorded CI/deployment workflow evidence.  
**Purpose:** Establish one consistent engineering reference after the backend audit, billing, frontend subscription UI, and documentation PRs were merged.

## Verified merge state

| Repository | Change | State | Merge commit / note |
|---|---|---|---|
| `Umar-dahiru/My-School-Backend` | PR #27 — MVP baseline audit | Merged 15 Dec 2026 | `bc91da9387dd1e13c8dac666e38314024872d509` |
| `Umar-dahiru/My-School-Backend` | PR #28 — three-tier billing foundation | Merged 15 Dec 2026 | `3047e67022f6db7a046a53b1d93b6ec2f82fda91` |
| `Umar-dahiru/My-school-frontend` | PR #28 — three-tier subscriptions UI | Merged 15 Dec 2026, 05:38 UTC | `a407cd43205b541e9c4d66fa9228bf4e6e3f0692` |
| `Umar-dahiru/My-School-Backend` | PR #29 — documentation reconciliation | Merged 15 Dec 2026, 05:31 UTC | `27b45afb16c603e0e864c13fad196b77b5723252` |
| `Umar-dahiru/My-school-frontend` | PR #29 — frontend documentation correction | Merged 15 Dec 2026, 05:40 UTC | `1b325e20bf36b6477013664be2d866f887da983a` |

## Authoritative MVP billing model

| Tier | Price per student / term | Minimum invoice / term | Availability |
|---|---:|---:|---|
| Tier 1 — School Records & Results | ₦200 | ₦30,000 | Available |
| Tier 2 — Communication & Teacher Tools | ₦400 | ₦50,000 | Available |
| Tier 3 — Automation & Customization | ₦600 | ₦75,000 | Coming soon; unavailable and HTTP 402 |

The three-tier model supersedes optional per-feature purchasing for the MVP. Legacy feature catalogue/order/subscription tables and records are retained for historical compatibility; do not delete or rewrite them as part of the billing transition.

The merged backend foundation includes tier catalogue/pricing, school tier quote calculation, immutable enrollment/price snapshots, subscription status/history foundations, trial provisioning/backfill logic, and Platform Admin price controls. Quotes calculate eligible students on the server. Term boundaries use Africa/Lagos time. Historical terms on or before a school's enrollment baseline require an approved snapshot for the exact school/academic-year/term/start-date tuple; otherwise the quote fails closed with HTTP 409.

## Current frontend architecture

The frontend repository root remains the existing vanilla HTML/CSS/JavaScript ES-module application. The React 18/Vite/Tailwind project is staged under `react-app/`; it is not yet the root production entry point. The three-tier subscription UI PR #28 is merged into frontend `main`. The backend and frontend source branches now both contain the three-tier billing foundation and UI, although payment-proof submission/review and full subscription lifecycle remain incomplete.

## Verification and deployment state

- Backend CI on the billing merge commit completed successfully.
- The Cloudflare deploy workflow was skipped for the ordinary merge push; no Cloudflare deployment is confirmed by this reconciliation.
- No production Neon migration was run. The tier and enrollment-history migrations remain staged in source.
- No production data was reset, truncated, overwritten or otherwise changed by this documentation task.
- Frontend PR #28 and documentation PR #29 are merged; the frontend `main` commit is `1b325e20bf36b6477013664be2d866f887da983a`.
- Render static site `Nextech Testing React` (`srv-dcfh28avcj2c73d6965g`, `https://nextech-testing-react.onrender.com`) is connected to frontend repository `main`, publishes `react-app/dist`, and has a `live` deploy for frontend commit `1b325e20bf36b6477013664be2d866f887da983a`. This verifies the Render deploy completed. It remains a testing service; role-based/two-school browser E2E and production cutover are still release gates.
- Separate Render static site `Nextech Testing` (`srv-dccah7jrjlhs73eh0v8g`) still tracks `nextech/platform-admin-portal` and serves the repository root. It is not aligned to current `main`; do not treat it as the current deployment of the merged subscription UI.
- Vercel checks reported deployment rate limiting for all five configured projects. Render is the active frontend hosting target while that limit is unresolved.

## Open release gates

1. Configure private R2 storage and Worker binding with tenant-safe authorization, validation, retention and audit controls.
2. Implement payment-proof submission, Platform Admin payment review, and atomic subscription activation.
3. Complete subscription renewal, grace/read-only and ended/restricted lifecycle transitions.
4. Add mounted Express application tests for public/auth/platform/parent/billing/school route order, tenant isolation, role boundaries and tier gates.
5. Run browser E2E for quote calculation, Tier 3 denial, subscription history, Platform Admin price updates and core school workflows.
6. Validate representative historical enrollment counts and term start dates against approved school registers using a protected production-data copy.
7. Rehearse additive migrations on a populated copy; verify backups and restore before production application.
8. Verify the merged frontend PR #28 against backend API compatibility and complete role-based/two-school browser E2E.
9. Continue frontend testing on Render `Nextech Testing React`; complete role-based/two-school browser E2E before any production cutover.
10. Resolve whether the vanilla root app or React workspace is the intended production entry point, then align the chosen Render static site to the approved branch and publish directory.
11. Verify Cloudflare and Render deployed commit SHAs, health endpoints, monitoring and rollback separately. Do not treat source merge or CI success as deployment proof.

## Documentation interpretation rules

- `AUDIT.md` is the dated 14 December baseline; its original findings are historical and not a post-merge re-audit.
- `BLOCKERS.md` and `PROGRESS.md` contain historical checkpoints. Their older statements that backend PRs #27/#28 are unmerged are superseded by this snapshot.
- `NEXTECH_SMS_FEATURE_BILLING_DESIGN.md` is a superseded legacy design.
- `NEXTECH_SMS_DATABASE_DICTIONARY.md` is a historical schema inventory, not proof of the production schema.
- `NEXTECH_SMS_MASTER_PROJECT_DOCUMENTATION.md` and `NEXTECH_SMS_MULTI_TENANT_IMPLEMENTATION.md` should be read with their dated authority/reconciliation notes at the top.
- Frontend root `README.md` describes the root vanilla application and separately documents the staged React workspace.

## Safety boundary

This reconciliation changes documentation only. It does not run migrations, connect to Neon, change production records, alter secrets/environment variables, or deploy Cloudflare/Vercel/Render.
