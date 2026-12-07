# Nextech SMS — Requirements Traceability Matrix

**Purpose:** Connect approved product direction to documentation, repository evidence, and outstanding validation.  
**Status:** Working traceability baseline; product owner must approve proposed permissions and billing details.

| ID | Requirement area | Product requirement | Documentation | Current implementation status |
|---|---|---|---|---|
| NXT-001 | Product identity | Nextech SMS is a multi-tenant school-management SaaS | Master Project Documentation | Product direction documented |
| NXT-002 | Tenant onboarding | Platform creates a school tenant and unique school code | Master Project Documentation; SaaS Admin Guide | Foundation tables and code utility staged; onboarding API incomplete |
| NXT-003 | School sign-in | School Code + Email + Password | Master Project Documentation; API Reference | Login route changed; migration dependency and integration tests outstanding |
| NXT-004 | Platform sign-in | Separate global platform-admin login | Master Project Documentation; API Reference | Separate login/token path exists; platform APIs/dashboard incomplete |
| NXT-005 | Global identity | A global user may have memberships in multiple schools | Master Project Documentation; ERD | Schema/auth foundation exists; cross-school tests outstanding |
| NXT-006 | School roles | School roles belong to memberships, not global user role | Role Permission Matrix | Partial implementation; matrix awaits product-owner approval |
| NXT-007 | Teacher profile | Employment details are school-specific | Database Dictionary; ERD | Route and staged profile table added; migration/integration validation outstanding |
| NXT-008 | Tenant isolation | Every school-owned record and query is tenant-scoped | Tenant Isolation Audit; ERD | Partial route conversion; major gaps remain |
| NXT-009 | Academic structure | Nursery, Primary, JSS, SSS, classes, subjects, assignments | Master Project Documentation; API Reference | Legacy routes exist; tenant-safety validation incomplete |
| NXT-010 | Student management | Student records, admissions, imports, class history | School Admin Guide; API Reference | Tenant-scoping changes committed; tests and composite constraints outstanding |
| NXT-011 | Assessment/results | CA/exam scores, submission, review, correction history | Master Project Documentation; API Reference | Legacy workflows exist; full tenant audit incomplete |
| NXT-012 | Attendance | Daily and term attendance with correction approvals | Master Project Documentation; API Reference | Legacy workflows exist; tenant audit incomplete |
| NXT-013 | Reports | Report cards, configuration, PDF/ZIP output, snapshots | Master Project Documentation; API Reference | Several settings/report changes scoped; full export and relationship audit outstanding |
| NXT-014 | Optional features | Schools request optional features with per-term prices | Master Project Documentation; SaaS Admin Guide | Product workflow documented; implementation not evidenced |
| NXT-015 | Payment approval | SaaS admin approves/rejects activation requests | SaaS Admin Guide | Not implemented as complete module |
| NXT-016 | Feature lifecycle | Activation, expiry, renewal without data deletion | Master Project Documentation; SaaS Admin Guide | Not implemented as complete module |
| NXT-017 | Document designer | Validated versioned templates and safe data bindings | Master Project Documentation | Requirements documented; implementation not evidenced |
| NXT-018 | PDF renderer | Puppeteer/Chromium renderer with PDFKit fallback | Master Project Documentation | PDFKit exists; new renderer not evidenced |
| NXT-019 | AI comments | AI drafts report comments; teacher reviews and approves | Master Project Documentation; School Admin Guide | Requirements documented; implementation not evidenced |
| NXT-020 | Messaging | Tenant-specific announcements, email, SMS, attachments | Tenant Isolation Audit; API Reference | In-app announcements remain core; separate `email_messaging` and `sms_messaging` entitlement checks now protect external delivery actions; background-job tenant propagation and delivery integration tests remain outstanding |
| NXT-021 | Security audit | Audit sensitive actions and platform operations | Master Project Documentation; Operations Runbook | Activity logging exists; coverage and retention review incomplete |
| NXT-022 | Data preservation | Preserve IDs, scores, attendance, reports, and history | Operations Runbook; Implementation Status | Migration is staged only; no validation executed |
| NXT-023 | Environment separation | Keep Sava1, Sava2, and Cloudflare DB separate | Operations Runbook; Environment Configuration | Rules documented; no DB operations performed |
| NXT-024 | Release safety | No release before tenant tests and migration validation | Operations Runbook; Implementation Status | Release blocked pending validation |

## Acceptance evidence

For each requirement, the implementation team must attach:
- Relevant commit(s) and source files.
- Automated test names/results.
- Migration/schema verification evidence, where applicable.
- Cross-tenant test evidence for tenant-owned behavior.
- Product-owner approval for product/permission decisions.
- Release approval for deployment-related requirements.

## Current release decision

The multi-tenant implementation is **not production-ready**. The current branch is an intermediate engineering state. The largest release blockers are incomplete tenant scoping, incomplete tenant-aware constraints, public branding resolution, background job tenant propagation, platform administration, and unvalidated migration/rollback procedures.
