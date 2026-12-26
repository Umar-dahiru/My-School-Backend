# Nextech SMS MVP Decisions

This file records decisions adopted from the Master Autonomous Agent Prompt. Product defaults are not evidence that production has been migrated or charged.

| Area | Adopted decision |
|---|---|
| Trial | 14 days with Tier 2 access. |
| Billing basis | Active/enrolled students counted at term start; mid-term additions billed next term; no proration. |
| Tier pricing | Tier 1 ₦200/student/term; Tier 2 ₦400/student/term; Tier 3 ₦600/student/term. |
| Minimum invoice | Tier 1 ₦30,000; Tier 2 ₦50,000; Tier 3 ₦75,000 per term. |
| Availability | Tier 1 and Tier 2 available; Tier 3 unavailable and presented as Coming soon. |
| Currency | NGN; store integer kobo; display naira. |
| Fee categories | No monetary amounts; per-student Paid/Owe only. |
| Parent fee view | Read-only status by fee category. |
| Email | One Nextech sending domain; school name in subject/body; rate-limited per school; no customer-supplied sending domains. |
| Exam questions | Simple teacher-created paper workflow; MCQ and theory; no CBT or randomization. |
| Result sheets | Classic, Modern, Minimal built-in templates only for Tier 1/2. |
| Staff invites | Single-use, expire after 24–48 hours. |
| OTP | 10-minute expiry, maximum 3 attempts. |
| Rate limits | Login 5/minute/IP; OTP 3/5 minutes/phone; invites 10/hour/school. |
| Passwords | Minimum 8 characters and common-password blocklist. |
| Session | 15-minute access token and 7-day refresh token. |
| Timezone | Africa/Lagos (WAT). |
| Retention | Never automatically delete school data; deletion only through an approved request process. |

## Implementation decisions
- Keep the existing optional-feature tables and records intact as historical data; the three-tier model is additive.
- Use append-only `student_enrollment_events` to reconstruct the latest student status/admission state immediately before the term-start boundary in `Africa/Lagos`. The authenticated tenant's `school_id` is always server-derived.
- Each school receives a date-only enrollment-history baseline. Term starts strictly after that baseline use event history; a term start on or before it requires an exact-term, Platform Admin-approved enrollment snapshot. Never infer pre-baseline status from current student records.
- Enrollment events and approved snapshots are append-only for application roles. Platform Admin snapshot approval records actor, timestamp, count and rationale; duplicate snapshots cannot be overwritten. The API also requires an explicit server-validated attestation that the count was checked against the official school register, and verifies the term start date against Report Settings.
- A quote snapshots tier price, minimum, student count, school, academic year, term, enrollment source and (when used) the approved snapshot ID, and expires after 30 minutes.
- Seed tier prices with `ON CONFLICT DO NOTHING` so rerunning the staged migration cannot overwrite Platform Admin price changes.
- Backfill active schools without a current subscription into the prompt's 14-day Tier 2 trial; this is a staged migration only and has not been run on production.
- Allow one global user to hold memberships in multiple schools and roles. Password verification happens before school selection. Each access/refresh session binds to one selected membership, school and role; do not combine roles in a session. Switching requires fresh authentication and another school choice. Preserve existing global user IDs and historical memberships; no destructive migration is required.
- Publish the tier names and prices publicly through `/api/public/tiers`; tier catalogue rows are non-sensitive and readable without tenant context, while tier writes remain platform-admin-only.
- Retire school and public legacy per-feature ordering/pricing APIs with HTTP 410; keep legacy records and tables for historical reference. Legacy Platform Admin feature catalogue and feature-order payment review APIs are also retired.
- Retire SMS sending from the MVP with HTTP 410, including announcement SMS delivery. School email messaging remains a Tier 2 capability.
- Disable new custom grading configuration as a Tier 3 capability; retain previously saved grading settings for existing schools so historical score interpretation is not silently changed.
- Treat analytics, custom document templates, custom report layouts, signatures and development assessment settings as Tier 3/Coming soon; preserve existing stored customizations but do not expose them in Tier 1/2.
- Payment-proof upload/retrieval is not active in this release; legacy feature-order payment review routes remain HTTP 410. When school subscription proofs are introduced, store bytes in the existing `STUDENT_PHOTOS` KV namespace through `currentPrivateFileStorage()` using `paymentProofStorageKey(schoolId, uploaderId, proofId)`. Return no public URL; serve only through the authenticated Worker after confirming the requester is the uploader or an administrator of the same school. Do not add R2 or another storage service, and do not expose payment submission until the route and authorization tests exist.
