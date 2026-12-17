# Nextech SMS — SaaS Administrator Guide

**Audience:** Authorized Nextech platform operators  
**Status:** Backend platform APIs and an initial separate SaaS admin portal are implemented; operational completeness and end-to-end verification remain in progress.

## 1. Platform authority

SaaS administrators have global platform authority through a separate platform identity and `platform_admins` membership.

Do not use a school administrator account for platform operations. Do not grant platform privileges by changing a school membership role.

Every sensitive platform operation should record the acting administrator, target school/feature, action, reason, timestamp, and outcome.

## 2. School onboarding

A proposed safe onboarding workflow:

1. Collect and verify the school's legal/display name and contact details.
2. Create the school tenant.
3. Generate a unique school code in the `NXT-XXXXXX` format.
4. Create the initial school administrator identity and membership.
5. Deliver the school code and first-login instructions securely.
6. Confirm the school is active.
7. Record onboarding actor and timestamp.
8. Confirm the school can sign in without exposing another tenant's data.

School code changes must use an audited workflow. Never silently recycle a code previously assigned to another school.

## 3. School lifecycle management

Platform operators may need to:
- Activate or suspend a school.
- Review school memberships and enable/disable access within a tenant; the last active school administrator is protected from deactivation.
- Review school profile and contact details.
- Issue or rotate a school code under the approved policy.
- Review school membership status.
- Suspend access without deleting academic records.
- Preserve tenant data during suspension, expiry, or contract changes.

Suspension must not be implemented as destructive deletion.

## 4. Feature catalogue management

Each optional feature should have:
- Stable feature key.
- Display name and description.
- Availability/status.
- Price amount.
- Currency.
- Billing period (for example, per term).
- Effective date/version.
- Optional dependency/eligibility rules.

Price changes must affect new requests only. Existing requests and activations must retain their original price snapshots.

## 5. Feature activation review

Expected workflow:
1. Open a school's pending feature request.
2. Verify selected features and billing period.
3. Verify calculated total and currency.
4. Verify payment reference/evidence through the approved payment process.
5. Approve or reject with a recorded decision note.
6. On approval, create activation records with start and expiry dates.
7. Notify the school of the decision.
8. Keep a complete decision and activation history.

A pending or rejected request must not grant access to a paid feature. Duplicate approvals must not create duplicate activations.

## 6. Feature expiry and renewal

- Notify the school before expiry according to the configured policy.
- Allow renewal requests.
- Expire access according to the activation record.
- Retain all data and historical output created while the feature was active.
- Do not delete documents, reports, templates, or records when access expires.
- Record renewal, extension, cancellation, and expiry events.

## 7. Cross-tenant support access

Any future support feature that allows platform staff to inspect school data must:
- Require explicit authorization.
- Require a reason/ticket reference.
- Be time-limited.
- Be read-only by default.
- Show a clear support-access banner where appropriate.
- Log the platform actor and every access/action.
- Prevent support access from silently becoming a school membership.

## 8. Platform security

- Use a separate platform login path.
- Require strong platform credentials and appropriate MFA when available.
- Rate-limit login attempts.
- Revalidate platform-admin status on requests.
- Audit school lifecycle, code changes, price changes, payment decisions, and support access.
- Never expose database credentials or secrets.
- Never use global database access as a shortcut around tenant isolation.

## 9. Operational restrictions

The current multi-tenant code is an intermediate implementation and is not production-ready. The platform operator guide does not authorize:
- Running the staged migration.
- Seeding or resetting any database.
- Connecting to Sava1, Sava2, or the separate Cloudflare Neon database.
- Deploying or changing hosting.
- Performing cross-tenant support access.

Each action requires separate explicit authorization and a verified environment.

## 10. Implementation status

The repository currently contains the foundation for schools, memberships, platform-admin identities, school-code handling, and separate platform login. A complete SaaS admin dashboard, onboarding API, school lifecycle management, feature catalogue, payment review, activation/expiry workflow, and audit reporting remain to be implemented and tested.


### Membership administration verification

Backend CI run 632 passed all 124 automated tests, including HTTP-level tests for school-scoped membership listing, audited membership status changes, and protection of the last active school administrator. Frontend JavaScript syntax checks passed. Browser end-to-end testing remains outstanding.
