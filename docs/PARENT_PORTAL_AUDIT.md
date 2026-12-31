# Parent Portal and Admin Parents — Backend Audit

**Branch:** `dev`  
**Last source inventory:** 31 December 2026  
**Scope:** Parent authentication, parent-child links, Parent Portal reads, parent-school chat entry points, and the school Admin Parents area.

This document records source-level implementation and known gaps. A source route existing is not proof of live behavior. CI, database migration application, live role tests and browser tests are tracked separately in `PROGRESS.md`.

## 1. Backend route inventory

All paths below are mounted under `/api`.

| Method and path | Authentication / role | Tier / entitlement | Tenant and record scope | Authorization matrix |
|---|---|---|---|---|
| POST `/auth/parent-register` | Public; local + shared rate limits | None | Creates global parent account; email uniqueness enforced | Enumerated |
| POST `/auth/parent-verify-email` | Public; verification rate limits | None | Hashed, expiring signup code; signup purpose only | Enumerated |
| POST `/auth/parent-resend-verification` | Public; verification rate limits | None | Pending unverified account only; invalidates prior signup code | Enumerated |
| POST `/auth/parent-login` | Public; local + shared login rate limits | None | Global parent identity; generic credential/status failure | Enumerated |
| POST `/auth/forgot-parent-password` | Public; local + shared recovery limits | None | Generic response; parent email lookup does not disclose account existence | Enumerated |
| POST `/auth/reset-parent-password` | Public; local + shared reset limits | None | One-use hashed reset token, 30-minute expiry; revokes refresh sessions | Enumerated |
| POST `/auth/parent-school-link` | Authenticated parent | No separate route tier; eligible school visibility requires Tier 2+ | School code + admission number + guardian identity match; creates/refreshes pending link only | Enumerated |
| GET `/auth/parent-school-links` | Authenticated parent | Only eligible active/trial/grace Tier 2+ schools returned | Authenticated parent ID; school-bound child joins | Enumerated |
| GET `/auth/parent-students?schoolId=` | Authenticated parent | Parent Portal school eligibility | Exact parent ID + supplied school ID + approved links | Enumerated |
| GET `/auth/parent-students/:studentId/photo?schoolId=` | Authenticated parent | Existing student-photo feature; viewing remains available | Exact approved parent-school-child link | Enumerated |
| POST `/auth/parent-students/:studentId/photo` | Authenticated parent | Tier 3 student passport photo entitlement; add-only | Exact approved link; refuses overwrite when a photo already exists | Enumerated |
| GET `/auth/parent-profile-photo?schoolId=` | Authenticated parent | Existing-photo viewing is not gated by upload entitlement | Parent's own school profile only; approved link | Enumerated |
| POST `/auth/parent-profile-photo` | Authenticated parent | Tier 3 + `allow_parent_profile_photos` school setting | Parent's own profile in the approved school | Enumerated |
| DELETE `/auth/parent-profile-photo?schoolId=` | Authenticated parent | Tier 3; existing profile-photo behavior retained | Parent's own profile in the approved school | Enumerated |
| POST `/auth/parent-change-password` | Authenticated parent; current password required | None | Global parent account; revokes refresh sessions after change | Enumerated |
| POST `/auth/parent-update-phone` | Authenticated parent; current password required | None | Global parent account only | Enumerated |
| POST `/auth/parent-request-email-change` | Authenticated parent; current password required | Existing email provider configuration | Global parent account; new address stored only in verification row until confirmed | Enumerated |
| POST `/auth/parent-confirm-email-change` | Authenticated parent; one-time code | None | Own parent account; one-time code with purpose `email_change` | Enumerated |
| GET `/auth/parent-students/:studentId/notices?schoolId=` | Authenticated parent | Parent Portal school eligibility | Approved child only; class/level/parent audience filtered; text-only body | Enumerated |
| GET `/auth/parent-students/:studentId/attendance?schoolId=` | Authenticated parent | Existing attendance entitlement | Approved child only; current term date window | Enumerated |
| GET `/auth/parent-students/:studentId/results/periods?schoolId=` | Authenticated parent | Parent Portal school eligibility | Approved child only; existing `approvedOnly()` report approval rules | Enumerated |
| GET `/auth/parent-students/:studentId/results?schoolId=&classId=&year=&term=` | Authenticated parent | Existing report rules; QR additionally requires Tier 3 verification feature + school QR setting | Builds existing report payload, then returns only the linked child; never returns other class students | Enumerated |
| GET `/auth/parent-school-info?schoolId=` | Authenticated parent | Parent Portal school eligibility | Approved parent-school link only; school contact and current term fields | Enumerated |
| POST `/auth/admin-parent-password-reset` | Dedicated school-admin authentication; revalidates active membership and parent link | None | Own school only; global parent reset email sent after school-scoped authorization; audited | Enumerated |
| POST `/auth/admin-parent-resend-verification` | Dedicated school-admin authentication; revalidates active membership and parent link | None | Own school only; pending/unverified parent; audited | Enumerated |
| GET `/parent-links/class-parents` | School admin or teacher | Tier 2 | Admin sees own school's approved parent links; teacher sees approved links for assigned classes only | Enumerated |
| GET `/parent-links/requests?status=&q=&page=&limit=` | School admin | Tier 2 | Current school only; paginated parent/student joins | Enumerated |
| PATCH `/parent-links/:id/decision` | School admin | Tier 2 | Current-school pending request only; approve/decline + optional reason; audited | Enumerated |
| GET `/parent-links/parents?q=&status=&page=&limit=` | School admin | Tier 2 | Parents with a relationship row in current school; child-name search is school-bound | Enumerated |
| GET `/parent-links/parents/:parentId` | School admin | Tier 2 | Parent must have a relationship row in current school; linked children and activity scoped to school | Enumerated |
| GET `/parent-links/parents/:parentId/eligible-students?q=` | School admin | Tier 2 | Active students in current school; excludes pending/approved/rejected links until explicit unlink | Enumerated |
| POST `/parent-links/parents/:parentId/links` | School admin | Tier 2 | Current-school parent + active current-school student; only new/unlinked relationship; audited | Enumerated |
| PATCH `/parent-links/parents/:parentId/links/:linkId/unlink` | School admin | Tier 2 | Current-school relationship only; status changes to `unlinked`, row preserved, audited | Enumerated |
| POST `/auth/logout` | Authenticated session | None | Revokes the current session using the session-type header | Existing shared auth route |

Parent-school chat routes remain in the chat-specific section of `docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md`; they are not duplicated in the table above.

## 2. Authentication and account flows

| Flow | Current source behavior | Current status |
|---|---|---|
| Parent registration | Creates pending account and hashed email verification code; shared/local rate limits | Implemented; live email delivery not tested in this task |
| Email verification | Six-digit code, 10-minute expiry, attempt limit; signup purpose only | Implemented |
| Resend verification | New rate-limited route invalidates previous signup code and sends a new one | Implemented |
| Parent login | Email/password; generic credential/status failure; records last successful sign-in | Implemented |
| Forgot/reset password | Generic forgot response; one-use hashed reset token; reset revokes refresh sessions | Implemented |
| Link child | School code + admission number + guardian email/phone match; creates pending relationship | Implemented |
| Approval/decline | School admin decision is final while pending; optional review note; activity log | Implemented |
| Unlink/relink | Unlink preserves row and audit history; a new request/manual link is possible only after unlink | Implemented |
| Multiple schools | Parent home loads approved school links and children per school; child selection is stored in sessionStorage, not the page URL | Implemented in frontend source; runtime proof pending |
| Parent photo | Parent's own profile photo requires Tier 3 + school setting; existing photo read remains available | Existing implementation retained |
| Student photo | Parent can add only when no photo exists; Tier 3 feature required | Existing add-only behavior retained; a separate parent-upload school setting for student photos is not present in current helper |

## 3. Authorization and privacy findings

- Parent auth routes are mounted before the generic school middleware. Each parent endpoint checks `req.user.isParent` and validates the exact approved parent-school-child relationship before returning child data.
- Parent child IDs are validated as UUIDs before query use. A foreign-school or unlinked child is returned as not found, not as another family's record.
- Result generation reuses `buildBrowserReportPayload()` and `approvedOnly()`; the response filters the class report down to the linked child before serialization.
- Teacher parent contacts use a separate read-only route. The query requires approved links and matches the teacher's class-teacher assignment or active teacher assignment. It does not expose parent status, account controls or activity history.
- Admin parent routes remain behind `adminOnly` and Tier 2. Platform admins are rejected from school parent routes and should use existing platform tools.
- Admin password-reset and resend-verification actions use `authenticateSchoolAdminPlatformAction`, which revalidates the active school-admin membership without retaining tenant context, then verifies the parent has a relationship in that same school before using global parent-account tables.
- Parent actor activity logs use a nullable `activity_logs.user_id` and include `parentAccountId=...` in details; this avoids a foreign-key violation against staff `users`. Admin parent detail reads both parent and admin actions by the parent ID.
- Parent account email changes use a distinct `email_change` purpose and `target_email` in the existing verification table. Signup verification is constrained to purpose `signup`.
- The route authorization matrix has explicit entries for all routes listed above. The disposable PostgreSQL integration harness discovers routes and exercises auth/tenant cases; a full dedicated parent identity/guessed-ID matrix is still required.

## 4. Known gaps and product questions

1. **Office role:** the current membership model has no `office_admin` role. Do not grant office parent-management access by guessing.
2. **Disable/enable:** `parent_accounts.status` is global across schools. The UI labels a suspended account as global, but no disable/enable action is implemented. Confirm whether the requested action should suspend the global parent account or disable access only in one school.
3. **Student photo school setting:** the existing `allow_parent_profile_photos` setting clearly gates a parent's own profile photo. The student-photo helper currently checks Tier 3 but has no separate parent-upload setting. Confirm whether the same setting should also gate parent-uploaded student photos.
4. **Dev database target (resolved 31 December 2026):** the existing Cloudflare dev Worker’s Hyperdrive binding points to the sole current development database, Neon project `Nextech SMS Cloudflare`, database `nextech_sms`, Neon branch label `main`. This is not the Git `main` branch; under `AGENTS.md`, it is the current development database and contains test data. No separate Neon branch/database was created. The additive chat Stage 4, parent last-sign-in and parent email-change migrations were applied transactionally and verified.
5. Parent result, attendance, notices and school-info endpoints have source-level tests but still need real dev test-account verification. No real parent/student data was used.
6. Parent notice counts on the home page are available notices, not read/unread state. The app does not yet store parent notice-read markers.

## 5. Current verification and LATER

- Source-level tests were added for parent routes, link state transitions, activity logging, account actions, child scoping and admin actions.
- Backend CI run [53044909676](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53044909676) passed all three jobs on commit `e7ce29c31a194b88cb4db72ebf2dc2b34ff2353d`; Cloudflare dev deployment run [53044909699](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/53044909699) passed.
- Frontend CI run [53044915355](https://github.com/Umar-dahiru/My-school-frontend/actions/runs/53044915355) passed on commit `83eb3ca3c36ccf6686acbf175b7262ca21479c7d`; Render deployment `dep-dcrd09brjlhs73f9m8vg` is live.
- At the time of this source-audit snapshot, no database schema had been applied and no test parent/student records had been created. The later 31 December database-reconciliation entry in `PROGRESS.md` supersedes the database status; no parent/student test records or email-provider calls were made.
- A full dedicated parent identity/guessed-ID matrix and authenticated browser verification remain required before Phase E can be marked complete.
- The exact additive migration files are `sql/migrations/20261231_parent_last_sign_in.sql` and `sql/migrations/20261231_parent_email_change.sql`; they are in the PostgreSQL integration sequence.

LATER: automated SMS/WhatsApp notifications, fee collection/payment processing, student accounts, parent-to-parent messaging, paid infrastructure, and platform-admin cross-school parent management outside existing platform tools.


## 31 December 2026 — Development database reconciliation

The current dev Worker’s actual Hyperdrive target was verified rather than inferred from branch names. The existing Neon `main` branch is the backing database for the development Worker; it is the only current database under the development-only project rules in `AGENTS.md`. No new branch or database was created.

The approved additive chat Stage 4 and parent-account migrations were applied in one transaction. Verification confirmed all five chat tables, tenant RLS policies on the three Stage 4 tables, both read-marker columns, the parent sign-in column, both email-change columns, and the retention cleanup function. The cleanup function returned zero; no chat rows were present or deleted. The full authenticated browser/role matrix remains outstanding.
