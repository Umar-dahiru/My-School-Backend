# Platform Admin Audit — Backend

**Branch:** `dev` only  
**Scope:** Source-level audit of the platform-owner API and existing subscription/billing implementation. No schema, application, or billing changes were made for this audit.

## Access boundary

- Platform-only routes are mounted in `src/app.js` behind `authenticate` and `platformAdminOnly`: `/api/platform/*` and `/api/platform/billing/*`.
- Platform authentication is a separate identity/token kind backed by `platform_admins`; ordinary school administrators, teachers, parents and unauthenticated users must not pass this boundary.
- Public application submission and public feature/catalogue reads are intentionally separate from platform-only management.
- Existing route authorization matrix: `docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md`. Subscription-specific matrix: `docs/SUBSCRIPTION_AUDIT.md`.

## Platform API inventory

All paths below are mounted under `/api`. Unless marked public, access is platform-admin only.

| Method | Route | Purpose / current behavior | Who may use |
|---|---|---|---|
| POST | `/auth/platform-login` | Platform sign-in; separate platform identity | Public, rate-limited credentials |
| POST | `/auth/platform-forgot-password` | Start platform password recovery | Public, rate-limited |
| POST | `/auth/platform-reset-password` | Complete token-based platform password reset | Valid reset token |
| GET | `/auth/me` | Validate current platform identity (also shared auth path) | Authenticated platform admin |
| POST | `/platform/schools` | Manually provision a school and first administrator; starts existing 14-day Tier 2 trial | Platform admin |
| GET | `/platform/schools` | Search/list schools with status and summary fields | Platform admin |
| GET | `/platform/schools/:schoolId` | School detail | Platform admin |
| GET | `/platform/schools/:schoolId/memberships` | List school members | Platform admin |
| PATCH | `/platform/schools/:schoolId/memberships/:membershipId/status` | Enable/disable a school membership | Platform admin |
| GET | `/platform/schools/:schoolId/domains` | List domains and verification state | Platform admin |
| POST | `/platform/schools/:schoolId/domains` | Add domain and return DNS verification instructions | Platform admin |
| PATCH | `/platform/schools/:schoolId/domains/:domainId` | Update domain state, verification, or primary status | Platform admin |
| GET | `/platform/schools/:schoolId/enrollment-snapshots` | Read approved historical enrollment snapshots | Platform admin |
| POST | `/platform/schools/:schoolId/enrollment-snapshots` | Approve historical enrollment snapshot | Platform admin |
| PATCH | `/platform/schools/:schoolId/status` | Change school status | Platform admin |
| POST | `/platform/schools/:schoolId/rotate-code` | Rotate school code; returns new code | Platform admin |
| GET | `/platform/features` | List legacy feature catalogue | Platform admin |
| POST | `/platform/features` | Create feature catalogue entry | Platform admin |
| PUT | `/platform/features/:featureId` | Update feature catalogue entry | Platform admin |
| GET | `/platform/tiers` | Read subscription tiers and prices | Platform admin |
| PATCH | `/platform/tiers/:id` | Update tier price/availability | Platform admin |
| GET | `/platform/schools/:schoolId/feature-orders` | Read legacy feature orders | Platform admin |
| POST | `/platform/schools/:schoolId/feature-orders/:orderId/decision` | Decide legacy feature order | Platform admin |
| GET | `/platform/school-applications` | List school applications by status | Platform admin |
| PATCH | `/platform/school-applications/:applicationId/decision` | Approve/provision or decline application; approval uses existing trial logic | Platform admin |
| GET | `/platform/audit-logs` | Read platform audit events | Platform admin |
| GET | `/platform/schools/:schoolId/code-history` | Read school-code history | Platform admin |
| GET | `/platform/billing` | Read payment review queue | Platform admin |
| POST | `/platform/billing/payments/:paymentId/confirm` | Confirm a pending transfer and activate/renew paid subscription | Platform admin |
| POST | `/platform/billing/schools/:schoolId/trial-extension` | One-time trial extension | Platform admin |
| PATCH | `/platform/billing/schools/:schoolId/plan` | Schedule plan for next renewal | Platform admin |
| POST | `/platform/billing/schools/:schoolId/suspend` | Suspend school with reason | Platform admin |
| POST | `/platform/billing/schools/:schoolId/reactivate` | Reactivate school with reason | Platform admin |

## Existing source files and responsibilities

- `src/app.js`: mounts public application routes and platform-only routers; platform routes are protected before router handlers.
- `src/routes/auth.js`: platform login and password recovery endpoints alongside school auth.
- `src/middleware/auth.js`: authenticates the platform token and enforces platform-admin access.
- `src/routes/platform.js`: school provisioning, registry, member status, domains, feature catalogue, tiers, applications, audit log, school-code history and legacy feature orders.
- `src/routes/platformBilling.js`: payment confirmation, trial extension, next-renewal plan changes, suspend/reactivate.
- `src/routes/publicSchoolApplications.js`: public school application submission; not an admin route.
- `src/routes/publicFeatures.js`: public read-only catalogue/availability; not an admin route.
- `src/utils/subscriptionLifecycle.js` and subscription middleware: shared date-derived lifecycle and write restrictions; platform actions must continue using these rules.
- `src/config/billingSettings.js`: billing display settings; private bank/contact values are Cloudflare Worker variables, not repository content.
- `docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md`: existing route/role policy; all future platform routes must be added here.

## Current frontend-to-API usage

The React platform screens call these API families:
- Dashboard: `GET /auth/me`, `GET /platform/schools?limit=100`, `GET /platform/tiers`, `GET /platform/audit-logs?limit=10`.
- Operations: `GET /platform/school-applications`, `GET /platform/schools`, `GET /platform/features`, `GET /platform/audit-logs`, school detail/memberships/domains/code-history/enrollment snapshots/feature orders, plus the corresponding existing decision, status, provisioning, domain, feature and membership write routes.
- Billing: `GET /platform/billing`, `POST /platform/billing/payments/:paymentId/confirm`, trial extension, plan, suspend and reactivate routes.
- Tiers: `GET /platform/tiers`, `PATCH /platform/tiers/:id`.
- Enrollment snapshots: `GET /platform/schools`, `GET/POST /platform/schools/:schoolId/enrollment-snapshots`.

## Findings: broken, duplicated, missing, and risk

1. **Navigation is fragmented.** Dashboard, Operations, Billing, Tiers and Enrollment Snapshots each render their own header/navigation; the same destinations are repeated inconsistently. No five-item mobile tab bar or shared desktop sidebar exists.
2. **The platform dashboard is a summary, not an owner home.** It shows school counts, tier count and recent audit events, but not pending applications, payment queue, trials ending within seven days, grace/read-only schools, reported issues, student billing, amounts due/paid or global search.
3. **Operations is overloaded.** Applications, schools, features, payments/legacy orders and audit are combined in one large component with local tab state and a selected-school panel. This makes list and detail states easy to confuse and makes mobile navigation/deep links weak.
4. **School detail is partial.** Existing data/actions cover memberships, domains, feature orders, code history and enrollment snapshots, but the requested Overview/People/Billing/Domains/Activity/Notes/Danger zone information architecture, internal notes and subscription timeline/invoice view are not all present as a single school detail route.
5. **Billing is split across two places.** Current subscription payment review lives in Platform Billing; legacy per-feature orders are still surfaced in Operations. Legacy feature ordering is retired for school-facing use (HTTP 410), so the admin UI should clearly label historical records rather than present this as a second live billing workflow.
6. **Audit log is raw-event oriented.** Existing immutable audit records are available, but the owner-facing sentence format, school/person/date/type filters, text search, expandable raw event code and CSV export need to be checked/implemented in the UI without rewriting stored events.
7. **Missing owner tools.** Pilot entitlement overrides, a free-limit usage meter, targeted/global announcement scheduling, and internal school notes are not identified as complete owner workflows. Support-mode “view as school” is explicitly out of scope and must not be built.
8. **Safety checks need systematic proof.** Existing platform route mount is protected, and billing matrix documents role denials and tenant-scoped 404 behavior. The full route-by-route matrix for every existing/new platform endpoint, guessed school/member/payment IDs, and unauthenticated/parent/teacher/school-admin/platform-admin cases needs automated evidence.
9. **No platform owner browser crawl evidence is recorded.** Current docs identify pending mobile authenticated browser verification for platform routes; no proof yet for 360px and 390px, deep links, refresh, console errors, cut-off text or all screen states.

## Existing billing and subscription behavior (do not duplicate)

The canonical billing/lifecycle implementation is already present:
- School billing and invoice creation/payment submission live under `/api/billing`.
- Platform payment review and confirmation live under `/api/platform/billing`.
- Subscription lifecycle is date-derived in one shared utility: trial, active, due soon, grace, then read-only.
- School administrators can submit a payment for review; only platform admins can confirm it.
- Invoice amounts and student counts are snapshots; do not recalculate historical invoices.
- Trial extension is one-time; plan changes apply at next renewal; suspension preserves safe reads and school data.
- Bank transfer settings are private Worker variables. Never put actual bank details in docs or source.
- Existing billing audit and role matrix remain authoritative: see `docs/SUBSCRIPTION_AUDIT.md` and `docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md`.

## Missing API/data capabilities to resolve before implementation

- Confirm whether current school/member/domain/audit endpoints provide all fields needed for the redesigned pages; add only additive, tested routes when absent.
- Determine whether school notes already have a storage model before proposing a new table. Do not add a database without owner approval.
- Confirm whether existing announcement routes support platform-wide and school-targeted start/end scheduling; do not assume school announcement APIs can safely be reused.
- Confirm whether current entitlement infrastructure can represent time-bounded pilot overrides without a new storage model.
- Provider quota measurements may not be available to the app. Show measured values only; otherwise direct the owner to the provider dashboard.
- Do not build “view as school”; it creates cross-school impersonation and privacy risks. Later design must be read-only, time-limited, reason-coded, explicitly consented, and fully audited, with strict prevention of writes and access to private parent/student material.

## Next implementation order

1. Shared platform shell/navigation and design tokens, with platform-only route guard and consistent loading/empty/error/retry states.
2. Owner home and global search using existing real endpoints only; label unavailable billing metrics “No data yet”.
3. Separate school list and school detail routes; reuse existing school, membership, domain, activity and billing APIs.
4. Review queue and payment queue, with explicit confirmations and existing audited server decisions.
5. Sentence-based audit UI and CSV export.
6. Owner tools only after confirming existing data/entitlement/announcement support; do not invent persistence or create infrastructure.
7. Add route authorization tests and 360px/390px screenshots/browser crawl for all screens.

## Support-mode design (future only; DO NOT BUILD)

A future “view as school” support mode must be read-only, short-lived, require a typed reason and explicit school selection, display a persistent “Viewing as [school] — read-only” banner, never issue a school-admin token, and never permit mutations, password resets, exports of sensitive parent/student data, or chat access. All reads must be scoped and logged with operator, school, reason, start/end time and accessed screen. Risks include cross-school data exposure, session confusion, accidental mutation, overbroad parent/student access, and audit gaps. Prefer a purpose-built redacted support view over impersonation.

## Audit conclusion

The backend already contains a useful platform-admin API and canonical billing/lifecycle logic. The main redesign need is a coherent owner-facing information architecture and evidence-driven safety/quality work, not a replacement billing system.
