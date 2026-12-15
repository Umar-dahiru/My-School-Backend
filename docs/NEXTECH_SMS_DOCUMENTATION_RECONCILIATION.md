# Nextech SMS — Documentation Reconciliation and Release Snapshot

**Snapshot date:** 15 December 2026  
**Scope:** Backend and frontend GitHub repositories, documentation, merge state and recorded CI/deployment workflow evidence.  
**Purpose:** Establish one consistent engineering reference after the backend audit and billing PRs were merged.

## Verified merge state

| Repository | Change | State | Merge commit / note |
|---|---|---|---|
| `Umar-dahiru/My-School-Backend` | PR #27 — MVP baseline audit | Merged 15 Dec 2026 | `bc91da9387dd1e13c8dac666e38314024872d509` |
| `Umar-dahiru/My-School-Backend` | PR #28 — three-tier billing foundation | Merged 15 Dec 2026 | `3047e67022f6db7a046a53b1d93b6ec2f82fda91` |
| `Umar-dahiru/My-school-frontend` | PR #28 — three-tier subscriptions UI | Open; not merged | Feature branch remains separate from frontend `main` |

## Authoritative MVP billing model

| Tier | Price per student / term | Minimum invoice / term | Availability |
|---|---:|---:|---|
| Tier 1 — School Records & Results | ₦200 | ₦30,000 | Available |
| Tier 2 — Communication & Teacher Tools | ₦400 | ₦50,000 | Available |
| Tier 3 — Automation & Customization | ₦600 | ₦75,000 | Coming soon; unavailable and HTTP 402 |

The three-tier model supersedes optional per-feature purchasing for the MVP. Legacy feature catalogue/order/subscription tables and records are retained for historical compatibility; do not delete or rewrite them as part of the billing transition.

The merged backend foundation includes tier catalogue/pricing, school tier quote calculation, immutable enrollment/price snapshots, subscription status/history foundations, trial provisioning/backfill logic, and Platform Admin price controls. Quotes calculate eligible students on the server. Term boundaries use Africa/Lagos time. Historical terms on or before a school's enrollment baseline require an approved snapshot for the exact school/academic-year/term/start-date tuple; otherwise the quote fails closed with HTTP 409.

## Current frontend architecture

The frontend repository root remains the existing vanilla HTML/CSS/JavaScript ES-module application. The React 18/Vite/Tailwind project is staged under `react-app/`; it is not yet the root production entry point. The three-tier subscription UI PR #28 is open and unmerged. Consequently, backend `main` and frontend `main` are not yet aligned on the new subscription experience.

## Verification and deployment state

- Backend CI on the billing merge commit completed successfully.
- The Cloudflare deploy workflow was skipped for the ordinary merge push; no Cloudflare deployment is confirmed by this reconciliation.
- No production Neon migration was run. The tier and enrollment-history migrations remain staged in source.
- No production data was reset, truncated, overwritten or otherwise changed by this documentation task.
- Frontend PR #28 remains unmerged; its earlier feature-branch CI success does not establish that frontend `main` includes the new UI.
- Earlier checks recorded Vercel deployment quota limitations. Recheck the actual deployment state separately before release.

## Open release gates

1. Configure private R2 storage and Worker binding with tenant-safe authorization, validation, retention and audit controls.
2. Implement payment-proof submission, Platform Admin payment review, and atomic subscription activation.
3. Complete subscription renewal, grace/read-only and ended/restricted lifecycle transitions.
4. Add mounted Express application tests for public/auth/platform/parent/billing/school route order, tenant isolation, role boundaries and tier gates.
5. Run browser E2E for quote calculation, Tier 3 denial, subscription history, Platform Admin price updates and core school workflows.
6. Validate representative historical enrollment counts and term start dates against approved school registers using a protected production-data copy.
7. Rehearse additive migrations on a populated copy; verify backups and restore before production application.
8. Reconcile and merge frontend PR #28 only after reviewing its current diff, backend API compatibility and required checks.
9. Verify Cloudflare and Vercel deployed commit SHAs, health endpoints, monitoring and rollback separately. Do not treat source merge or CI success as deployment proof.

## Documentation interpretation rules

- `AUDIT.md` is the dated 14 December baseline; its original findings are historical and not a post-merge re-audit.
- `BLOCKERS.md` and `PROGRESS.md` contain historical checkpoints. Their older statements that backend PRs #27/#28 are unmerged are superseded by this snapshot.
- `NEXTECH_SMS_FEATURE_BILLING_DESIGN.md` is a superseded legacy design.
- `NEXTECH_SMS_DATABASE_DICTIONARY.md` is a historical schema inventory, not proof of the production schema.
- `NEXTECH_SMS_MASTER_PROJECT_DOCUMENTATION.md` and `NEXTECH_SMS_MULTI_TENANT_IMPLEMENTATION.md` should be read with their dated authority/reconciliation notes at the top.
- Frontend root `README.md` describes the root vanilla application and separately documents the staged React workspace.

## Safety boundary

This reconciliation changes documentation only. It does not run migrations, connect to Neon, change production records, alter secrets/environment variables, deploy Cloudflare/Vercel/Render, or merge the frontend PR.
