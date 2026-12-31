# Parent Portal and Admin Parents — Backend Audit

**Branch inspected:** dev  
**Phase:** A inventory; source review only. No application code or database records changed.

## Backend route inventory

All paths are mounted under /api. Parent authentication is mounted before the generic school-membership middleware. Parent-link administration is mounted after school authentication, membership, subscription and Tier 1 middleware.

| Method | Path | Authentication / role | Tier / entitlement | Tenant scope | Authorization matrix |
|---|---|---|---|---|---|
| POST | /api/auth/parent-register | Public; shared + local rate limits | None | Global parent account | Not individually enumerated |
| POST | /api/auth/parent-verify-email | Public; verification rate limits | None | Email + hashed expiring code | Not individually enumerated |
| POST | /api/auth/parent-login | Public; login rate limits | None | Parent account | Not individually enumerated |
| POST | /api/auth/parent-school-link | Bearer parent identity; parent role | No explicit route tier; link visibility later requires active Tier 2+ | School code lookup, student admission lookup, guardian email/phone match; creates pending link | Not individually enumerated |
| GET | /api/auth/parent-school-links | Bearer parent identity; parent role | Only active/trial/grace Tier 2+ school links returned | Authenticated parent ID; school-bound student/class joins | Not individually enumerated |
| POST | /api/auth/forgot-parent-password | Public; shared + local recovery limits | None | Generic response; hashed reset token | Not individually enumerated |
| POST | /api/auth/reset-parent-password | Public; shared + local reset limits | None | One-use, 30-minute hashed token; revokes refresh sessions | Not individually enumerated |
| GET | /api/auth/parent-students?schoolId= | Bearer parent identity; parent role | Child list has no explicit tier middleware; photo eligibility comes from existing feature check | Authenticated parent + supplied school; approved links only | Not individually enumerated |
| GET | /api/auth/parent-students/:studentId/photo?schoolId= | Bearer parent identity; parent role | Existing student passport photo feature | Exact approved parent-school-child link | Not individually enumerated |
| POST | /api/auth/parent-students/:studentId/photo | Bearer parent identity; parent role | Existing photo feature + Tier 3 eligibility; add-only | Exact approved parent-school-child link; atomic photo_path-is-null update | Not individually enumerated |
| GET | /api/auth/parent-profile-photo?schoolId= | Bearer parent identity; parent role | No explicit Tier 3 check on read | Authenticated parent's own profile row; requires an approved link in school | Not individually enumerated |
| POST | /api/auth/parent-profile-photo | Bearer parent identity; parent role | Tier 3 active subscription + school allow_parent_profile_photos setting | Authenticated parent's own school profile | Not individually enumerated |
| DELETE | /api/auth/parent-profile-photo?schoolId= | Bearer parent identity; parent role | Tier 3 active subscription; upload toggle not required | Authenticated parent's own school profile | Not individually enumerated |
| GET | /api/parent-links/requests | School membership + adminOnly | Tier 2 | req.user.schoolId; school-scoped joins | Not individually enumerated |
| PATCH | /api/parent-links/:id/decision | School membership + adminOnly | Tier 2 | Update constrained by request ID + current school ID + pending status | Not individually enumerated |
| Parent chat | /api/parent-school-chat/... | Parent identity or eligible school role; route-specific | Tier 2 parent_school_chat | School ID, approved link and conversation visibility | Chat-specific routes described, not the complete parent account route set |

## Authentication and account flows

| Flow | Existing behavior | Status |
|---|---|---|
| Registration | Public route validates name/email/phone/password, stores parent account and hashed verification code, sends email | Exists |
| Email verification | Six-digit code, 10-minute expiry, max 3 attempts | Exists |
| Resend verification | No dedicated resend route; re-registering a pending account invalidates the old code and sends another | Partial |
| Parent login | Email/password; parent access token and refresh session | Backend exists; frontend login route redirects to school login |
| Forgot/reset password | Generic forgot response; single-use hashed token expires in 30 minutes; refresh sessions revoked | Exists |
| Link child | School code + admission number + relationship; guardian email or phone must match | Exists |
| Approval/decline | School admin can approve/reject pending link and save optional note | Exists; no visible activity-log audit or direct parent outcome notification found |
| Parent photo | Own parent-school photo; Tier 3 and school setting required for upload | Exists |
| Multiple schools | Parent can have links across schools; frontend loads each school's children separately | Backend supports this, subject to Tier 2+ active subscription visibility |

## Authorization matrix and security findings

- docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md is marked Draft for product-owner approval and explicitly says it is not proof that all permissions are enforced. It describes parent chat, but does not enumerate the complete parent account, child, photo and admin parent routes.
- No dedicated parent/admin-parent route-by-identity matrix test file was found. Existing parent tests cover email templates, photo privacy/eligibility and chat stages.
- Parent authentication routes are mounted before the generic school-membership gate, so each route must enforce parent identity itself.
- Parent child listing and photo queries scope by authenticated parent ID and school ID. Child-photo access additionally checks the exact approved link.
- Parent-link requests have shared/local auth limits for registration/login/recovery, but no dedicated rate limiter was visible on POST /parent-school-link.
- Parent-link admin routes use adminOnly + Tier 2. Teacher access is denied by backend guard; there is no office-specific role implementation visible in this router.
- Link decision only updates rows whose status is pending. There is no unlink/reopen route. The handler does not visibly write an activity-log audit entry.
- The admin link-request GET returns all statuses, not only pending requests. There is no search, filter or pagination.
- Parent profile photo delete exists; student photo delete is not exposed to parents. Parent student-photo upload is add-only and uses an atomic conditional update.
- Error middleware returns a consistent top-level error field and redacts server diagnostics for 500 responses. Zod errors return 400. A full 5xx-free identity/guessed-ID matrix has not been run for this scope.

## Gaps against target

1. No admin parents list, search, filters, pagination or parent detail API.
2. No unlink, enable/disable, admin-initiated password reset email or resend-verification endpoints.
3. No parent activity timeline or complete audit entries for link decisions/admin actions.
4. No parent child detail, results, attendance, notices or profile API flow.
5. No parent account API for authenticated password/email/phone changes.
6. No fees placeholder route/API contract.
7. No parent school information/term dates API flow.
8. No complete route authorization matrix and identity/guessed-ID tests for parent endpoints.
9. No dedicated link-request rate limit visible.
10. No full backend 5xx matrix, browser crawler, screenshots, accessibility or slow-network evidence.

## Phase A limitations and LATER

Source review only: no live API calls, database writes, test records, browser sessions or outside service calls. Deployment-level responses, runtime logs, console errors, direct refresh and Render rewrite still require verification.

LATER: automated SMS/WhatsApp notifications, paid storage/hosting, student accounts, parent-to-parent chat, fee collection/payment processing, and platform-admin cross-school parent operations outside existing platform tools.