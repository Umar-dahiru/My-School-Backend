# Subscription Renewal and Expiry Audit

**Date:** 31 December 2026  
**Branch inspected:** dev  
**Scope:** Read-only source and current development-database inspection. No application code, subscription records, prices, or production settings were changed for this audit.

## What exists today

### 1. Subscription records and dates

The three-tier billing migration created:

- school_subscriptions: one current subscription per school, plus historical rows.
- Database status values: trial, active, grace, ended, and cancelled.
- Stored dates: trial start/end, paid-period start/end, and grace end. It also stores tier, student count, price/minimum snapshots, amount due, academic year and term.

New school provisioning and approval of a school registration application create a Tier 2 trial ending 14 days after approval. The migration also backfilled a 14-day Tier 2 trial for existing active schools that had no subscription.

The development database currently has two schools and two trial rows. One trial end is already in the past while its stored status is still trial; the access resolver computes it as ended at request time. No paid active, grace, ended, or cancelled rows were found. This is test data, not a production-school report.

### 2. Current prices and quote calculation

The quote calculator uses integer kobo and computes: maximum of (student count × price per student) and the minimum invoice.

The quote endpoint counts students at the configured term start, using append-only enrollment events where available. For terms at or before the enrollment baseline it requires an exact Platform Admin-approved snapshot. It saves the student count and price/minimum snapshots in a 30-minute quote.

**Important price mismatch:** the live development database currently stores Tier 1 at ₦150/student (₦30,000 minimum), Tier 2 at ₦300/student (₦50,000 minimum), and Tier 3 at ₦500/student (₦75,000 minimum). The original migration seeded ₦200/₦400/₦600, but the current catalogue values have since been changed. The requested prices in the renewal brief are ₦200/₦400/₦600 with the same minima. No prices were changed during this audit.

### 3. Active writable subscription check

The API mounts authentication, school-membership validation, academic-coordinator restrictions, requireSubscriptionAccess, and a Tier 1 check before the school routes.

The access resolver calculates a state from the stored dates and the stored status. A missing or ended subscription returns HTTP 402. The billing routes are deliberately exempt so a school can still inspect subscription information and request a quote.

At present, the grace period is **read-only immediately**: safe HTTP methods can pass, but writes are rejected. This differs from the requested 14-day grace period in which all normal features should continue working. There is no seven-day due-soon state.

### 4. Billing routes and records

School billing routes currently provide:

- Read current subscription.
- Read up to 50 subscription-history rows.
- Read the tier catalogue.
- Calculate and save a term quote.

The database already has billing_quotes and payments tables. Payment records have a pending-review/approved/rejected status and fields for a private proof object, but the active subscription billing API does not create a payment from a quote, submit payment, confirm payment, create receipts, or extend a paid period. The legacy per-feature payment endpoints are retired with HTTP 410. AGENTS.md says payment proof upload is not active and legacy proof routes remain HTTP 410.

### 5. Entitlement-gated routes and screens

The global school API middleware applies subscription access and Tier 1 access to school routes. Tier 2 and Tier 3 checks are available through the tier middleware and are used by feature-specific endpoints. The /api/billing/* endpoints bypass the subscription gate so billing can remain available after expiry.

The React school screen is /subscriptions (School subscription). It displays the current plan/status, trial and period dates, tier cards, a quote calculator, and subscription history. It does not have a renewal action, payment-reference flow, bank details, waiting-for-confirmation state, invoice/receipt downloads, or lifecycle banners.

The Platform Admin screens include platform operations (applications, schools, audit trail), tier pricing, and enrollment snapshots. Existing platform APIs can list schools, change school status, edit tier pricing, approve enrollment snapshots, and inspect audit logs. Legacy per-feature order review is retired. There is no platform subscription-payment queue or lifecycle action screen.

### 6. What a school sees when a plan lapses

When the resolver computes an ended subscription, the school API returns HTTP 402 with a general message such as “Your school subscription has ended. Renew to continue.” This is not a stable machine-readable billing error code. Because the global gate runs before the school routes, it also blocks ordinary school GET requests. There is no implemented allowlist for viewing/printing published results, data export, QR verification, or parent viewing after expiry.

During grace, reads are allowed but writes are blocked immediately. The current school subscription page only calls out grace as read-only; it has no trial-days-left, due-soon, grace-end, or read-only banners. Parent-specific and teacher-specific expired messages are not implemented in the subscription middleware.

## Missing or different from the requested lifecycle

- One date-derived lifecycle with the states trial, active, due soon, grace (14 days, fully working), and read-only.
- Africa/Lagos date-boundary rules and controllable-clock coverage for every boundary.
- A seven-day warning window, a 14-day full-access grace period, and a separate read-only state after grace.
- Stable HTTP 402 error codes and role-specific wording.
- A read-only allowlist for published result viewing/printing/downloading, export, QR verification, and parent published-result viewing.
- Consistent write blocking across every write route, including chat, notices and photo uploads, without blocking allowed reads.
- Tier downgrade behavior that hides higher-tier features without deleting data or photos.
- School-admin-only lifecycle banners and a complete Billing page.
- Invoice/payment submission, payment-reference display, waiting-for-confirmation state, payment history, and downloadable receipts.
- Platform Admin billing queue and audited actions: confirm payment, one-time trial extension, plan change, suspend and reactivate.
- In-app reminders at seven days before end, due date, start of grace, and read-only.
- A route authorization matrix covering every allowed/blocked route and guessed IDs belonging to another school.
- 360px screenshots of each lifecycle banner, Billing page and Platform Admin billing screen.

## No-change statement

This audit did not alter prices, subscription rows, school data, invoices, payment records, or application code. The next implementation work must preserve all school data and photos; expiry must never delete or invalidate existing result-sheet QR tokens.
