# NEXTECH SMS — Engineering Progress

**Updated:** 26 December 2026  
**Working branch:** `dev` only. `main` is untouched.  
**Purpose:** Current implementation and launch-readiness status. This file supersedes the stale December 15 billing-only progress snapshot.

## Phase status

| Phase | Scope | Status | Evidence / qualification |
|---|---|---|---|
| 0 | Result-sheet foundation and fixed layouts | Complete | Owner accepted the fixed-layout baseline; shared renderer and data contract retained. |
| 1 | Template gallery and per-section selection | Complete | Four registered sample designs and per-section `designByLevel` flow are recorded in frontend source. |
| 2 | Result-sheet templates, data and PDF layout verification | Complete with owner-reported live checks | Four-template flow and PDF layout work implemented; owner reported result generation working. Full final regression is still checklist item 9. |
| 3 | Student passport photos and role/class access | Implemented; owner test evidence recorded historically | Admin/teacher scope rules are documented. Re-run in final regression. |
| 4 | Staff/admin/parent profile pictures | Implemented; entitlement tests green | Staff/admin and parent write routes require Tier 3; parent view remains available. Parent toggle applies to upload; delete remains possible. |
| 5 | QR publish and verification | Implemented; owner-reported manual verification | Owner reported QR verification and result generation working. Re-run in final regression. |
| 6 | Security audit, regression and cleanup | **In progress** | Checklist below remains open. |

## Recent verified change

- Parent profile-picture upload and delete now require the `profile_pictures` Tier 3 entitlement. Upload also requires `allow_parent_profile_photos`; delete remains available when uploads are disabled. Existing photo viewing remains available.
- Source/documentation commit live on the backend `dev` branch: `f33ea5a14affa00590858c038a1f84beaa6f8ed1`.
- Backend CI run [51933786241](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51933786241) passed JavaScript validation/tests, disposable PostgreSQL tenant/RLS integration, and Worker bundle validation.
- Cloudflare deployment run [51933786240](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/51933786240) passed validation, deployment and deployed DB-readiness smoke test.
- The three approved legacy Render services were suspended (not deleted) after the user's platform-login confirmation: `My-School-BackendI`, `My-School-Backend (ibnu-abbas)`, and the old static `nextech-testing.onrender.com`. `smartschool-api`, `ibno-abbas-backend-testing`, and the React testing frontend remain active.
- The React testing frontend last recorded on `dev` at `8bbf9e1d247694ad4f78b76f39e8621650fb4a5a`; its logo work was previously reported live. Reconfirm current deployment state during this checklist.

## Autonomous launch-readiness checklist

Items are updated in order. A status is not complete merely because a static review or isolated unit test passed.

| Item | Work | Status | Commit / notes |
|---|---|---|---|
| 1 | Reconcile `AGENTS.md` and `PROGRESS.md` across both repos | **Done** | Backend commit `5ffa2d6`; frontend commit `f07d10e`. Backend CI `51959733823`, Cloudflare deploy `51959733787`, frontend CI `51959752640`, and Render deploy `dep-dcnso1142hec73cj569g` all passed/live. |
| 2 | Route-by-route authorization and tenant isolation matrix for platform admin, school admin, teacher, parent and unauthenticated callers, including guessed foreign-school IDs | Not started | Requires mounted Worker/Express integration coverage for every route. |
| 3 | Apply defaults: restricted academic coordinator, private KV payment proofs, one active role/school per session | Not started | Add regression tests; preserve existing storage adapter and auth model. |
| 4 | Cross-isolate rate limiting | Not started | No new paid service/dependency; inspect existing bindings and choose safe implementation. |
| 5 | Non-disclosing secret fingerprint comparison and safe rotation plan | Not started | No values or fingerprints may be printed; do not rotate. Owner approval required before rotation. |
| 6 | Legacy services | Complete | Three approved services suspended; no deletion. Keep `smartschool-api` and `ibno-abbas-backend-testing` active. |
| 7 | `npm audit` in both repositories | Not started | Fix safe critical/high patch/minor issues only; report major upgrades. |
| 8 | Render SPA rewrite and README branch references | Not started | Configure `/*` → `/index.html`; remove inaccurate claims that `main` is the testing branch. |
| 9 | Real-flow regression | Not started | Email/phone login, platform login, all four result templates, student/profile photos, QR publish/verify, password reset. Record evidence. |
| 10 | Final plain-language readiness report | Not started | Separate completed work, owner tests, deferred work and risk explanations. |

## Owner-only tests to batch at the end

- Real Android browser refresh-cookie persistence and automatic renewal.
- Live login with the owner's account (school staff by email and phone, and platform admin).
- Any visual/browser checks that cannot be truthfully reproduced by CI or API tests.

Do not stop autonomous work for these. Record exact steps and expected results for one final owner test session.

## Rules

- Work only on `dev`; never touch `main`.
- Follow `AGENTS.md`; do not delete data, databases, services or branches; do not rotate secrets; do not add dependencies or paid services.
- Do not weaken/delete tests. Keep commits small and update this file after each checklist item.
- Report automated CI and actual deployment separately. A green build is not deployment proof.
- Keep legacy services suspended, not deleted. `smartschool-api` and `ibno-abbas-backend-testing` must remain active.
- Historical billing PRs and the December 15 documentation snapshot are background history, not the current phase/status.
