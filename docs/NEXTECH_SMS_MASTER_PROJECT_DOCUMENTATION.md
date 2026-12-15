> **Product and implementation authority update — 15 December 2026**
>
> For the current MVP, the authoritative subscription model is **three fixed per-student tiers per term**, replacing optional per-feature purchasing as the active billing model. Current documented pricing: Tier 1 — ₦200/student/term (₦30,000 minimum); Tier 2 — ₦400/student/term (₦50,000 minimum); Tier 3 — ₦600/student/term (₦75,000 minimum), marked Coming soon and unavailable. Tier 1 and Tier 2 are selectable; Tier 3 must remain unavailable and return HTTP 402 where its API surface is exposed. New and newly approved schools receive a documented 14-day Tier 2 trial.
>
> Legacy optional-feature tables and historical records are preserved; they are not the active MVP billing workflow. Payment proof submission/review and activation are not complete because private R2 storage is not configured. The tier schema/migration is staged and has not been applied to production Neon. No production Cloudflare deployment was made by the backend merge.
>
> Backend PR #27/#28/#29 and frontend PR #28/#29 are merged into their respective `main` branches. Frontend PR #28 introduced the three-tier subscription UI; frontend PR #29 corrected the repository README. The frontend root entry point remains the vanilla application; `react-app/` is a staged React/Vite migration workspace, not yet the root production entry point. Render static site `Nextech Testing React` is connected to frontend `main`, publishes `react-app/dist`, and has a live deploy for commit `1b325e20bf36b6477013664be2d866f887da983a`. It is the active testing deployment; E2E and production cutover remain outstanding. The separate `Nextech Testing` static site still tracks `nextech/platform-admin-portal`. Vercel checks had reported deployment rate limiting, so Render is the current frontend hosting target. This dated authority note supersedes older conflicting billing/framework status statements in the historical sections below. See `NEXTECH_SMS_DOCUMENTATION_RECONCILIATION.md` for the verified release state.

---

# Nextech SMS — Master Project Documentation

**Document status:** Consolidated product and engineering reference  
**Product:** Nextech SMS  
**Repository:** `Umar-dahiru/My-School-Backend`  
**Active implementation branch:** `main`  
**Initial market:** Nigeria  
**Long-term market:** International  
**Primary architecture:** Multi-tenant school-management SaaS

> This document distinguishes confirmed product requirements, current repository implementation, and work that remains planned or unverified. A feature described as a target is not necessarily implemented or production-ready.

---

## 1. Product vision

Nextech SMS is a multi-tenant School Management System operated as a SaaS product. It provides a shared application platform for multiple schools while keeping each school's users, academic records, configuration, reports, communications, and enabled features isolated.

The platform owner operates the SaaS control plane. Each school controls its own academic operations and school data. Schools may use the shared platform without receiving access to another school's records.

The product is Nigeria-first, with support for Nigerian school structures and workflows, while keeping the architecture extensible for other countries, grading conventions, currencies, languages, and academic calendars.

### Product principles

1. **Tenant isolation by design:** every school-owned record belongs to exactly one school.
2. **Global identity, school-scoped membership:** a person may work with more than one school without duplicating their sign-in identity.
3. **School autonomy:** school administrators manage their school's users, classes, subjects, academic settings, and records.
4. **Modular SaaS:** optional capabilities can be enabled per school and billed independently.
5. **Preserve school data:** migrations and upgrades must preserve existing IDs, scores, attendance, reports, and history.
6. **Human accountability:** AI can assist staff but cannot autonomously approve or alter academic decisions.
7. **Operational safety:** migrations, seeds, resets, and production deployments require explicit authorization and a verified target.

---

## 2. Product ownership and responsibilities

### SaaS/platform operator

The platform operator is responsible for:
- Creating and managing school tenants.
- Issuing and maintaining unique school codes.
- Managing platform-wide users and platform administrators.
- Configuring optional feature catalogue entries and their prices.
- Reviewing school feature-payment requests.
- Approving or rejecting feature activations.
- Managing platform-wide service health, releases, and subscription operations.
- Auditing cross-tenant administrative actions.

Platform administrators are global identities. A platform administrator must not gain school access merely by passing a school-admin role check. Any cross-tenant support access must be explicit, authorized, and audited.

### School

Each school is responsible for:
- Its school profile and branding.
- School administrators, teachers, and other permitted school memberships.
- Classes, subjects, teacher assignments, students, and academic records.
- Academic year, term, grading, attendance, and report configuration.
- Selecting optional features and paying for requested activations.
- Reviewing and approving AI-generated report comments before publication.

A school owns and controls its own tenant data. Platform operation does not imply ownership of school academic records.

---

## 3. Tenant identification and sign-in

### School code

Every school receives a platform-generated, globally unique school code. Current format:

`NXT-XXXXXX`

Example: `NXT-A7K92P`.

Implementation utility:
- `normalizeSchoolCode(value)`
- `isValidSchoolCode(value)`
- `generateSchoolCode()`

The current validator expects `NXT-` followed by six uppercase letters/digits from an ambiguity-reduced alphabet. The database must enforce uniqueness, and creation must retry on collisions.

School codes are case-insensitive for lookup and immutable by default. A code change or regeneration must be an audited platform-level operation with old/new values and actor information recorded.

### Login contract

School-member login uses:
- School Code
- Email
- Password

The school code identifies the tenant. A custom domain or subdomain may provide branded access and help resolve the school context in a future URL-routing flow, but it does not silently replace the current school-code authentication contract unless that contract is deliberately revised and documented.

Platform administrators use a separate platform login and authorization path; they do not sign in as school administrators.

### Authentication requirements

- Normalize school code and email before lookup.
- Verify school, user, and membership are all active.
- Return a generic authentication failure for invalid code, email, password, inactive school, or inactive membership.
- Apply rate limiting to login attempts.
- Bind the issued school JWT to the global user ID, school ID, membership ID, and membership role.
- Revalidate user, school, and membership status on authenticated requests.
- Do not trust a client-supplied school ID as the source of tenant authorization.
- Provide a revocation/version strategy if session revocation requirements expand.

---

## 4. Identity, roles, and membership model

### Global identity

`users` represents a global sign-in identity. Authentication credentials and globally applicable identity fields live here.

A user may hold memberships in multiple schools. Removing a school membership must not delete the global identity or other memberships.

### School membership

`school_memberships` binds a global user to a school and stores that user's school-scoped role and status.

Current/target role model:
- **SaaS Admin / Platform Admin:** global platform authority.
- **School Admin:** administrative authority within one school.
- **Teacher:** teaching authority within one school.
- **Academic Coordinator:** school-scoped academic oversight, subject to finalized permission rules.
- **Parent/Guardian:** planned future role.
- **Student:** planned future role.

The legacy API maps the membership role `school_admin` to the existing request-facing role `admin` for compatibility. Authorization checks must use membership role and school context, not a global `users.role` value.

### Teacher employment profile

Teacher employment data is school-specific. `school_teacher_profiles` stores:
- School ID
- Global user ID
- School-specific display name
- Phone
- Gender
- Qualification
- Employment date
- Created/updated timestamps

This prevents one school's employment details from overwriting another school's profile for the same global identity.

A school administrator must not change a shared global email or password through a school-specific teacher profile operation.

---

## 5. Multi-tenant data architecture

### Core platform tables

- `schools`: tenant identity, name, school code, status, timestamps.
- `school_memberships`: school/user membership and school-scoped role/status.
- `platform_admins`: global platform administrator membership.
- `school_code_history`: school-code issuance and change history.
- `users`: global sign-in identities.
- `school_teacher_profiles`: school-specific teacher employment details.

### Tenant-owned records

Every school-owned academic, configuration, communication, report, and operational record must carry `school_id`. The current legacy schema contains 38 tables, including the global `users` identity table. The staged migrations associate the legacy school-owned tables with tenants and add `school_teacher_profiles`. Disposable PostgreSQL 16 CI verifies the representative legacy backfill, forced RLS across 43 tenant-owned tables, 44 composite tenant foreign keys, four tenant-scoped association primary keys, and separate forced RLS policies for global `users` and `school_memberships`. This is not a production database migration.

At minimum, tenant ownership must cover:
- Classes, subjects, class-subject relations, students, and teacher assignments.
- Assessments, assessment sheets/drafts, results and corrections.
- Attendance, attendance edit requests, term attendance sheets/records.
- Academic history and promotions.
- School settings, admission settings, grading settings, and education-level settings.
- Report headers, term periods, fees, signatures, layouts, development assessments, and comments.
- Announcements, announcement reads/deliveries, attachments, SMS records, and audio assets.
- Activity/audit logs and future billing/feature-activation records.

### Database isolation layers

1. Application-level tenant scope on every query and join.
2. Tenant-aware foreign keys and unique constraints.
3. Request-scoped tenant context.
4. Transaction-local PostgreSQL tenant setting.
5. Row-level security (RLS) as defense in depth.
6. Automated tests proving that one school's identity cannot access another school's records.

RLS must not be treated as the only security boundary. Database roles with superuser or `BYPASSRLS` privileges may bypass policies. Application SQL must still explicitly scope tenant data.

### Request-scoped database context

The current database helper uses `AsyncLocalStorage` to carry the authenticated school ID through the asynchronous request chain.

- `currentTenantId()` returns the current school ID.
- `runWithTenantContext(schoolId, callback)` establishes an immutable tenant context.
- `runWithTenantIdentityLookup(schoolId, callback)` grants a narrow transaction-local global identity lookup context for school-admin/teacher membership creation.
- `runWithPlatformContext(callback)` establishes explicit platform control-plane context.
- `query()` executes context-aware queries in a short transaction and applies transaction-local `app.tenant_id`, `app.identity_lookup`, or `app.platform_auth` as appropriate.
- `transaction()` sets the same transaction-local context and passes a client to the callback.

All transaction statements must use the provided transaction client. Direct `pool.query` and background jobs require explicit review because they can bypass request context.

---

## 6. Academic modules

The current product is intended to support the following school workflow areas. Individual route coverage and tenant safety are tracked separately in the implementation status document.

### School structure
- School-configured education sections, created and ordered by each school in Class management.
- Existing schools retain their current section names during migration; new schools create the sections they use.
- Classes and class sections
- Subjects and class-subject assignments
- Teacher-to-class/subject assignments

### Student records
- Student admission and profile management
- Admission numbers and school-specific admission prefixes
- Class placement and transfer history
- Student import from spreadsheet
- Student status and academic history

### Teaching and assessment
- Teacher dashboard and assigned classes/subjects
- Assessment sheets and drafts
- Continuous assessment and examination scores
- Result compilation and approval workflows
- Teacher activity history

### Attendance
- Daily attendance
- Present, absent, late, and excused states
- Class-level attendance
- Attendance edit requests and approval
- Term attendance summary
- Configurable attendance editing window

### Promotion and graduation
- Promotion between classes
- Graduation between education levels
- Graduation from final SSS class
- Preservation of student class history

### Reports
- Nigeria-style report cards
- Configurable grading and CA/exam weights by education level
- Report periods and term dates
- School and level-specific signatures/layouts
- Attendance and development summaries
- Printing and PDF output
- Immutable historical report snapshots and template version references

The precise scoring rules must remain configurable per school and education level; defaults must not silently override a school's saved settings.

---

## 7. Modular SaaS features and billing

Optional capabilities are independently configurable and chargeable.

### Feature catalogue

The SaaS platform administrator manages:
- Feature name and description.
- Availability/status.
- Price per billing period/term.
- Currency.
- Any feature-specific eligibility or dependency.
- Effective dates/versioning of price configuration.

### School activation workflow

1. A school views the optional feature catalogue.
2. The school selects one or more features to activate.
3. The system calculates each feature's charge and the cumulative total for the selected billing period.
4. The school submits the activation/payment request and payment evidence/reference.
5. The SaaS administrator reviews the request.
6. The SaaS administrator approves or rejects it.
7. Activation occurs only after approval.
8. The system records activation, billing period, price snapshot, currency, payment reference, reviewer, decision, and timestamps.
9. Features expire or become due for renewal according to their billing period.
10. Expiry must not delete the school's data.

### Billing integrity

- Store price snapshots on each request/activation. Do not recalculate historical invoices from a changed catalogue price.
- Prevent duplicate approval and duplicate activation.
- Keep an auditable state history.
- Support multiple selected features and an accurate aggregate total.
- A rejected request must not activate the feature.
- An expired feature must not erase or corrupt records created while it was active.
- Feature availability checks must be enforced by the backend, not only hidden in the frontend.

Backend feature-catalogue, school-order, payment-submission, and SaaS Admin approval/rejection APIs exist in `src/routes/platform.js` and `src/routes/schoolFeatures.js`. An initial separate SaaS Admin frontend portal covers schools, memberships, feature catalogue, payment reviews, and audit history. The staged migrations passed disposable PostgreSQL 16 CI validation, including representative legacy backfill and expiry-service SQL/RLS checks; they have not been run against staging or production. Payment-provider verification, scheduled execution of the expiry job, renewal automation, and complete entitlement coverage remain open.

---

## 8. Document designer

The document designer is intended to begin with report cards and academic documents.

### Target capabilities

- Visual template editor.
- Configurable page layout, sections, text, tables, images, signatures, and school branding.
- Approved data-binding catalogue for school, student, class, term, grades, attendance, and development data.
- Validation and versioning of template JSON.
- Preview and print layout.
- HTML/CSS rendering to PDF using Puppeteer/Chromium.
- PDFKit fallback during migration until the new renderer is fully validated.
- Tenant-scoped template assets and media.
- Published template versions are immutable.
- Generated PDFs retain the template version used to create them.

### Security constraints

- No arbitrary JavaScript execution in templates.
- No arbitrary SQL in template bindings.
- Only approved data-binding identifiers and validated template JSON are accepted.
- Asset access must be tenant-scoped.
- Rendering must not expose data from another school.

---

## 9. AI-assisted academic features

### Initial AI feature: Report Card Comment Generator

AI may draft narrative comments using approved academic context.

Required workflow:
1. Gather only the permitted student/report context.
2. Generate a draft comment.
3. Show the draft to the responsible teacher.
4. Allow the teacher to review and edit.
5. Require explicit teacher approval before inclusion in a report.
6. Preserve who approved the final comment and when, where audit requirements apply.

AI must not autonomously:
- Change scores or grades.
- Approve or publish results.
- Alter student attendance.
- Make promotion/graduation decisions.
- Replace teacher or school-administrator accountability.

Data sent to an AI provider must be minimized, access-controlled, and handled under an explicit privacy policy and vendor configuration.

---

## 10. Messaging and notifications

The legacy application includes announcement and messaging capabilities, including email and SMS delivery workflows.

For multi-tenancy:
- Announcement records must be scoped by school.
- Recipient resolution must use students/guardians/staff from the same school.
- Attachments and delivery records must carry tenant ownership or be reachable only through a tenant-owned parent record with enforced constraints.
- Background delivery jobs must retain the school ID and load the correct school's branding.
- Retries and resumptions must not lose tenant context.
- Delivery logs and SMS costs must be attributable to the correct school.
- Public logo/branding URLs must resolve the intended school explicitly.

A single global settings lookup or global public logo endpoint is not sufficient for a multi-school deployment.

---

## 11. Technology and repository architecture

### Current backend stack

- Node.js (ES modules; Node.js 18+)
- Express 5
- PostgreSQL
- `pg` connection pool
- JWT authentication
- bcryptjs password hashing
- Zod request validation
- Helmet, CORS, Morgan, express-rate-limit
- PDFKit (current report/PDF fallback)
- Node built-in test runner

### Repository conventions

- Route handlers live under `src/routes/`.
- Authentication and authorization middleware live under `src/middleware/`.
- Database helpers and tenant context live in `src/db.js`.
- Shared business logic lives under `src/utils/` and `src/services/`.
- SQL schema and staged migrations live under `sql/`.
- Tests live under `test/`.
- Product and implementation documentation live under `docs/`.

### Main commands

- `npm start`: start the API server.
- `npm run dev`: run the development server with nodemon.
- `npm test`: run Node's built-in test suite.
- `npm run db:check`: database connectivity/schema check.
- `npm run migrate`: migration runner.
- `npm run seed`: demo seed.
- `npm run db:setup`: migration followed by seed.
- `npm run db:init`: initialization script.

**Safety warning:** Do not run database or seed commands as part of repository-only code review. The legacy seed/reset workflow contains destructive behavior and must be redesigned before use in a multi-tenant environment.

---

## 12. Environment and data safety

The project has distinct database environments:
- **Neon Sava1:** testing/staging.
- **Neon Sava2:** real school production data.
- **Nextech SMS Cloudflare Neon database:** separate new database.

These environments must never be treated as interchangeable.

Repository work must not connect to or modify any of these databases unless the owner explicitly authorizes a specific operation and target. Never infer the intended database from a branch name, environment variable, or deployment.

Current repository editing authorization:
- Work on GitHub repository `Umar-dahiru/My-School-Backend`.
- Use branch `main`.
- Do not create unrelated branches.
- Do not run migrations, seeds, resets, or deployments.
- Do not change Render, Vercel, Cloudflare, or other hosting configuration without explicit authorization.
- Preserve all existing data and identifiers.

---

## 13. Security and privacy requirements

- Tenant ID is derived from a verified school membership token, not request input.
- Every school-owned SQL read/write includes tenant predicates and tenant-consistent joins.
- Every school-owned insert sets `school_id`.
- Update/delete statements include tenant scope.
- Foreign-key relationships between tenant-owned records include tenant identity where needed.
- Global identities are not deleted when a single school membership is removed.
- School administrators cannot grant platform-level authority.
- Platform endpoints are separate from generic school APIs.
- Background workers carry tenant context explicitly.
- Public endpoints must resolve a school explicitly and must not default to a legacy tenant.
- Uploads, exports, PDFs, logos, and document assets are tenant-scoped.
- Audit logs capture sensitive administrative actions.
- Secrets and credentials must never be committed to the repository.

---

## 14. Migration and release strategy

The staged multi-tenant migration is additive in intent. It must preserve:
- Existing user IDs and password hashes.
- Student IDs and admission numbers.
- Class/subject/assignment relationships.
- Scores, assessments, attendance, and correction history.
- Report settings, comments, signatures, and historical snapshots.
- Existing files/attachments and their parent relationships.

### Required migration process before rollout

1. Confirm exact legacy schema and database target.
2. Take and verify a recoverable backup.
3. Restore a disposable copy of the exact schema/data shape.
4. Run the migration only against that disposable copy.
5. Verify row counts and IDs before/after.
6. Verify every legacy record is assigned to the correct legacy school.
7. Verify all primary keys, unique constraints, foreign keys, and RLS policies.
8. Verify behavior under the actual least-privileged application database role.
9. Test rollback/recovery procedures.
10. Run the complete application test suite and cross-tenant isolation tests.
11. Obtain explicit approval for the chosen staging database.
12. Deploy to staging, verify, then plan production separately.

No migration is production-ready solely because its SQL file exists or has passed static inspection.

---

## 15. Current implementation snapshot

The following items have code changes committed to `main`, but remain subject to integration and migration validation:

- School-code normalization, validation, and generation utility.
- Staged schools/memberships/platform-admin/school-code-history schema foundation.
- School-code + email + password login contract.
- Separate platform login path.
- JWT membership binding and request authentication revalidation.
- AsyncLocalStorage tenant context and transaction-local PostgreSQL tenant setting.
- Tenant-aware RLS policies in the staged migration.
- School-scoped school-admin membership management.
- Tenant-scoped education, admission, grading, and report configuration updates.
- Tenant-scoped student, class, subject, and assignment route changes.
- School-scoped teacher management and school-specific teacher profiles.
- SQL filter multi-placeholder parameter binding and unit test coverage added.

These changes do **not** mean the multi-tenant upgrade is complete or safe to deploy.

---

## 16. Known blockers and unfinished work

### Critical architecture blockers

- Staged migration has not been executed or validated against a disposable copy of the exact schema.
- Migration constraints and report table names/keys require database-level verification.
- Composite tenant foreign keys are incomplete.
- Tenant-aware unique constraints are incomplete for business keys such as admission numbers, class names, subject codes, and teacher assignments.
- Direct `pool.query` calls and non-request code paths still require a repository-wide audit.
- Background email/SMS workers currently load announcements/settings without an explicit tenant context.
- Public branding routes currently read a global settings row and need school resolution.
- Global/demo reset routes and seed scripts are not safe for a multi-tenant production system.
- Platform administrator APIs and explicit audited cross-tenant operations are not complete.
- School onboarding and school-code lifecycle management are not complete.

### Route and service audit still required

Audit and convert every query, join, insert, update, delete, export, and aggregate in:
- Dashboard and overview.
- Assessments and exam papers.
- Attendance and term attendance.
- Promotions and student class history.
- Results and result corrections.
- School reports and report approvals.
- Announcements, recipients, SMS, email, and attachment handling.
- Public branding and logo delivery.
- Activity/audit history.
- Background delivery jobs and resumers.

### Product features not yet evidenced as implemented

The following billing capabilities have partial backend implementation and disposable PostgreSQL CI validation; they are not production-deployed:

- Feature catalogue and configurable term prices: platform API implemented.
- School feature selection and server-calculated term totals: school API implemented with immutable price snapshots and revision locking.
- Payment reference/evidence submission and SaaS Admin approval/rejection: backend workflow and audit history implemented; provider verification and receipt upload storage are not implemented.
- Subscription activation and entitlement checks: backend activation and selected module gates implemented.
- Subscription expiry: tenant-aware service and guarded CLI implemented; actual expiry SQL/event writes were validated against disposable PostgreSQL using a restricted non-BYPASSRLS role. A recurring scheduler is not configured.
- Automated renewal and expiry notifications are not implemented.

The following product capabilities remain unimplemented or not yet evidenced in the backend:

- Document designer and immutable template versioning.
- Puppeteer/Chromium report renderer.
- AI Report Card Comment Generator with teacher approval.
- Parent/guardian and student portals.
- Complete SaaS Admin dashboard and end-to-end tenant onboarding experience.

### Testing still required

- Run existing unit tests in a safe local environment.
- Add route tests for school membership and tenant scope.
- Add two-school integration tests.
- Test pooled-connection tenant context isolation.
- Test cross-tenant relationship and foreign-key rejection.
- Test duplicate school-code collision handling.
- Test school-specific teacher profiles for a user who belongs to multiple schools.
- Test background job tenant separation.
- Test legacy backfill counts and historical data preservation.
- Test public branding resolution for multiple schools.
- Add route and integration tests for feature selection, payment submission, approval/rejection, subscription activation, expiry, and cross-tenant isolation after the staged billing schema is validated on a disposable database.

---

## 17. Definition of done: multi-tenant foundation

The multi-tenant foundation is complete only when all of the following are true:

- [ ] School onboarding creates a school, school code, and first school administrator safely.
- [ ] School login and platform login are separate and fully tested.
- [ ] Global identity and school memberships support multi-school users.
- [ ] Every tenant-owned table has a verified `school_id`.
- [ ] Tenant-aware unique constraints and composite foreign keys are complete.
- [ ] Every route/service/background worker is tenant-scoped.
- [ ] Public branding resolves the requested school explicitly.
- [ ] Platform administrator APIs are separate, authorized, and audited.
- [ ] Seeds, resets, and operational scripts are safe or disabled for production.
- [ ] RLS is tested with the actual application database role.
- [ ] Two-tenant integration tests prove isolation across read/write/export/print/delete.
- [ ] Legacy migration and recovery are validated on a disposable copy.
- [ ] Staging rollout is approved and verified.
- [ ] Production rollout receives separate explicit authorization.

## 18. Definition of done: complete product documentation

Documentation is considered complete when it includes:
- [x] Product vision and ownership boundaries.
- [x] Confirmed login and school-code contract.
- [x] Global identity and school membership model.
- [x] Tenant data architecture and isolation requirements.
- [x] Current backend technology and repository conventions.
- [x] Core academic module scope.
- [x] Optional feature billing workflow and proposed technical data model.
- [x] Document designer requirements and technical design.
- [x] AI-assisted report comment workflow, human approval boundary, and technical design.
- [x] Environment/data safety rules and environment-variable reference.
- [x] Migration and rollout gates.
- [x] Current implementation snapshot and known blockers.
- [x] Requirements traceability matrix linking product scope, documentation, and implementation status.
- [x] Phased implementation roadmap with dependencies and exit criteria.
- [x] Open product-decision register for permissions, billing, identity, and future-scope approvals.
- [x] Partial tenant-isolation audit with high-risk paths and a two-tenant test matrix.
- [x] API route inventory extracted from the current Express route registrations; full request/response schemas and a formal OpenAPI contract remain outstanding.
- [x] Legacy table/column inventory and logical ER diagrams drafted; final data dictionary and ERD must be verified against a migrated schema.
- [x] Role-permission matrix drafted; product-owner approval remains outstanding.
- [x] Operations runbook drafted for backup, restore, monitoring, release, and incident response; operational verification remains outstanding.
- [x] School administrator and SaaS administrator workflow guides drafted; screenshots and release-specific instructions remain outstanding.
- [ ] Final migration and rollback runbook based on a validated migration.

This is a consolidated master reference, not a claim that every implementation detail or operational manual is finished. The remaining documentation items must be completed from verified source code and approved product decisions.

---

## 19. Change-control rules

- Update this document when a product decision changes.
- Update the implementation status document whenever code changes are committed.
- Mark features as implemented only when supported by repository code and tests.
- Record migration assumptions and unverified constraints explicitly.
- Do not remove unresolved blockers merely to make the project appear complete.
- Do not change production data, environment configuration, or hosting without explicit authorization.


## Documentation consolidation update — 7 December 2026

The repository documentation set now includes a master product reference, implementation status, API route inventory, legacy database table/column inventory, logical ER diagrams, draft role/permission matrix, operations runbook, and school/SaaS administrator guides. See `docs/README.md` for navigation.

Documentation is consolidated but not formally final. The remaining items that cannot be truthfully certified from static repository inspection or decided without product-owner approval are: exact API request/response schemas for every endpoint, final database keys/constraints and verified ERD, product-owner approval of role permissions, and migration/rollback procedures validated against a disposable copy of the exact legacy schema.

## Latest implementation progress — tenant-scoped dashboards

- Dashboard aggregates, grade distribution, activity feeds, teacher statistics, class assignments, and student breakdowns now use the current school's tenant data.
- Overview academic-year settings and the underlying attention/coverage insights are tenant-scoped.
- Static source review only; runtime tests, database migration validation, and cross-tenant integration tests remain outstanding.
- Results, attendance, promotion, and examination routes remain on the high-priority audit list.

## Latest implementation progress — tenant-scoped academic insights

- Sheet-status and academic coverage insights now resolve the active school context and scope the underlying school-owned records.
- Dashboard and results route audits remain open; current dashboard queries include unscoped global aggregates and results workflow operations still need explicit tenant predicates.
- Static inspection only; no tests or database execution have been performed.

## Latest implementation progress — assessments

- Assessment browse, score-sheet reads, bulk score validation, official score writes, and result-correction history now carry explicit school scope in the backend source.
- This work is source-reviewed only; no tests or database migration have been executed. Results review/correction routes and assessment sheet lifecycle workflows remain open tenant-audit items.

## Latest implementation progress — results workflow tenant scoping

- The results API now explicitly scopes score-sheet lookup, grading configuration, roster validation, settings, teacher assignments, correction validation/history, assessment-draft writes/deletes, and sheet submission/review state changes to the authenticated school.
- Tenant IDs are included in assessment-sheet and assessment-draft creation. SQL parameter positions were statically reviewed after adding the tenant parameter.
- This remains a source-reviewed milestone only. Automated tests, PostgreSQL validation, migration execution, and two-school integration tests have not been performed.
- Results exports/background processing and the remaining attendance, promotion, and examination route audits are still outstanding. The staged migration and tenant-aware uniqueness/foreign-key strategy remain unverified.

## Latest implementation progress — attendance tenant scoping

- Attendance sheets, bulk marking, summaries, school-day totals, teacher access checks, and attendance edit-permission workflows now carry explicit school scope in the backend source.
- Attendance and permission-request writes include the tenant identifier; class joins and teacher assignment checks are school-constrained.
- Source review only. Runtime tests, PostgreSQL validation, migration execution, and two-school isolation tests remain outstanding.

## Latest implementation progress — promotion and graduation tenant scoping

- Class promotion and level graduation now validate and update students/classes within the authenticated school. Class-history records include the tenant identifier.
- Promotion recommendations use school-scoped settings, approved assessments, and attendance history.
- Static review only; automated tests, PostgreSQL migration validation, and cross-tenant integration tests remain outstanding.

## Latest implementation progress — examination tenant scoping

- Exam papers, question banks, teacher access, lifecycle updates, and PDF/ZIP exports now use the authenticated school's data. Export branding and exam-question aggregates are tenant-scoped.
- Static source review only; automated tests, PostgreSQL validation, migration execution, and cross-tenant integration tests remain outstanding.

## Latest implementation progress — whole-school report tenant scoping

- Whole-school PDF reporting now uses tenant-scoped school details, enrolment and teacher counts, class/section summaries, grade distribution, academic averages, and attendance statistics.
- Class-teacher display names use school-specific profile data where available.
- Static source review only; automated tests, database validation, and migration/integration testing remain outstanding.

## Latest implementation progress — report-card and broadsheet tenant scoping

- Report-card rosters, scores, subject enrolments, development assessments, Head Teacher details, promotion recommendations, attendance history, cumulative broadsheets, and PDF/ZIP outputs now use the authenticated school's records.
- Report-route class/student lookups and academic joins are tenant-scoped; teacher display names use school-specific profile data where available.
- Static source review only. Automated tests, database execution, migration validation, and two-school integration tests remain outstanding.

## Latest implementation progress — term attendance tenant scoping

- Term attendance sheets, historical rosters, per-student totals, submission, and administrator review/reopening now use explicit school scope.
- Sheet and record writes include the tenant identifier; SQL parameter positions were statically reviewed.
- Runtime and migration tests remain outstanding.

## Latest implementation progress — public branding resolution

- Public branding and logo endpoints now require a school code and return branding only for that active school. There is no implicit legacy-school fallback.
- Frontend login/logo requests must pass the school code. Backend source change only; frontend integration and migrated-database verification remain outstanding.

## Latest implementation progress — messaging and notifications tenant isolation

- Announcements, staff/parent recipient selection, email/SMS queues, delivery status, attachments, SMS history, and activity logs now use school-specific records.
- Background delivery resumption runs within an explicit tenant context for each active school; email logo URLs resolve the correct school branding.
- Static source review only. Provider sends, runtime tests, PostgreSQL validation, migration testing, and multi-tenant background-worker integration remain outstanding.

## Latest implementation progress — school messaging and SMS administration

- Messaging and SMS history, retries, delivery status, provider references, and account statistics are now tenant-scoped.
- Background delivery jobs carry explicit school context, including scheduled recovery of pending deliveries.
- Static review only. Provider integration, runtime, database, and migration tests remain outstanding.

## Latest implementation progress — administrator safety

- School administrator membership changes now explicitly include tenant scope.
- The global demo-reset endpoint is disabled to prevent any school administrator from resetting another school's data.

## Latest implementation progress — SaaS platform registry

- Platform administrators now have a separate authorization guard and dedicated /api/platform routes for listing/searching schools, viewing school details and membership counts, and reviewing school-code history.
- Platform routes are mounted separately from school-member APIs. The initial registry is read-only; provisioning, lifecycle changes, feature billing, subscriptions, and payment approval are not yet implemented.
- Static review only; runtime and database tests remain outstanding.

## Latest implementation progress — platform school provisioning

- Platform administrators can now provision a school through one transaction, including its school code, initial administrator membership, tenant settings, and initial code-history record.
- Existing active global user identities can be linked without changing their global password. Disabled or platform-admin identities are rejected.
- Source review only. The provisioning transaction has not been executed or database-tested; production use remains blocked pending migration and rollback validation.

## Latest implementation progress — school lifecycle and platform audit

- Platform administrators can suspend/reactivate/archive schools, rotate school codes, review code history, and inspect a platform-wide audit log.
- Provisioning, status changes, and code rotation record platform audit events transactionally.
- Runtime/database validation remains outstanding; the platform audit schema is still only a staged migration.

## Latest implementation progress — optional feature billing

- SaaS Admin can manage feature catalog entries and per-term prices. Schools can select features, view server-calculated term totals, and submit payment references and evidence.
- SaaS Admin can approve or reject submitted orders. Approval creates school-specific feature subscriptions with an explicit expiry date; rejection does not activate features.
- Price/name/key snapshots and order history are retained. The billing schema is staged only; module feature gates, automated expiry/renewal, payment-provider verification, and runtime/database tests remain outstanding.

### Backend subscription enforcement — initial module mapping

The following optional module routes now enforce subscriptions server-side with `requireFeature()`. Requests fail closed with HTTP 403 when the school has no active subscription for the current academic year and term.

| Feature key | Protected backend module | Route mount |
|---|---|---|
| `exam_papers` | Exam paper authoring, submission, reopening, and PDF/ZIP export | `/api/exam-papers` |
| `attendance` | Daily attendance and term attendance | `/api/attendance`, `/api/term-attendance` |
| `school_analytics` | Whole-school summary/reporting | `/api/school-report` |
| `sms_messaging` | SMS account, sending, retries, and SMS announcement delivery | `/api/sms` and SMS-specific announcement actions |
| `email_messaging` | Email test, send, retry, and email-enabled announcement delivery | Email-specific announcement actions |

These keys are canonical integration identifiers defined in `src/utils/featureKeys.js`; protected routers import the constants rather than duplicating string literals. `test/featureKeys.test.js` covers registry uniqueness, key format, route mapping, and immutability; it passed in the latest GitHub Actions CI run. A SaaS Admin must create matching active entries in the feature catalogue before schools can order them; no feature rows are automatically seeded. Existing subscriptions are checked against the school settings academic year/current term. Core report cards under `/api/reports` and ordinary in-app announcements remain ungated.

Do not rename these keys after subscriptions exist without a compatibility/migration plan. The initial optional-module mapping now includes `sms_messaging`, which protects the dedicated SMS API and SMS announcement send/retry actions while leaving in-app announcement functionality available. Email delivery now has its own `email_messaging` key. Document designer, AI comments, and future portals still need implementation and entitlement mapping.

### Feature entitlement and expiry

- Tenant-aware feature entitlement helpers now check active subscriptions for the current school term. Expired subscriptions are denied and lazily marked expired with an audit event; records are retained.
- Billing totals and payment approval use cent-level amount matching. Optional modules still need to apply the feature gate when implemented.

### Feature order history

- Feature orders now use immutable revisions. Replaced drafts are cancelled, rejected orders remain in history, and each new selection receives a new revision with fresh price snapshots.
- Schools can inspect order revisions and event history; payment can only be submitted for the latest revision.

- Payment evidence links require HTTPS, payment amounts are matched to the cent, and payment approval is committed atomically with its platform audit event.

- Orders cannot be submitted or approved if any selected feature has since been deactivated; schools must create a revised selection first.

- Added an explicit manual command to grant platform-admin access to an existing active user. It was not executed; database selection and account authorization must be verified before use.

- Background email and SMS delivery now checks school lifecycle status before sending, preventing queued work from running for suspended or archived schools.

## Latest implementation progress — fail-closed feature period resolution

- Added `src/utils/featurePeriod.js` to resolve requested academic periods against school settings. Explicit nonblank values take precedence; missing values fall back to the school's configured period.
- Feature entitlement checks now deny access when the resolved academic year or term is missing, rather than issuing a subscription lookup with an incomplete period.
- Added `test/featurePeriod.test.js` for explicit periods, partial overrides, configured defaults, missing/incomplete settings, and blank-value fallback.
- The five focused period-resolution tests were executed in an isolated Node.js test harness and passed. The full repository `npm test` suite and database-backed integration tests were not run. No database access, migration, seed, or deployment was performed.

## Latest implementation progress — shared billing money calculations

- Added `src/utils/money.js` with shared conversion to integer minor units and cent-level amount comparison. It accepts PostgreSQL numeric strings and JSON numbers, and rejects negative or non-finite values.
- School feature-order totals, school payment submissions, and SaaS Admin payment approval now use the same helper instead of duplicating rounding expressions. Payment input validation rejects values with more than two decimal places before conversion.
- Added `test/money.test.js` for database-string conversion, zero values, exact matches, one-cent mismatches, and invalid inputs/precision. Decimal parsing is string-based to avoid binary floating-point rounding and rejects amounts with more than two decimal places.
- The three focused money-helper tests were executed in an isolated Node.js test harness and passed. The full repository `npm test` suite and database-backed billing workflow tests were not run. This is source-level consistency work; the staged billing migration and database workflow remain unvalidated.

## Latest billing validation review — payment evidence and decimal precision

- Corrected the payment evidence URL schema so string length/URL validation is applied before the HTTPS refinement. Empty evidence strings are normalized to an omitted optional value; non-empty evidence must be a valid HTTPS URL no longer than 1,000 characters.
- School payment amounts and SaaS feature catalogue prices now use the shared exact minor-unit parser to reject values with more than two decimal places before persistence. This keeps catalog pricing, order totals, payment submission, and approval comparisons on the same precision rule.
- Executed 14 focused Node.js unit tests in an isolated harness covering feature-key mapping, school-code generation/validation, academic-period resolution, and money conversion/comparison. All 14 passed. This was not the repository-wide test suite; Express/Zod route integration and database-backed billing tests remain outstanding.
- No database connection, migration, seed, deployment, or production-data operation was performed.

## Feature catalogue identifier integrity

- SaaS Admin feature updates now reject changes to an existing `featureKey`. Entitlement keys are integration identifiers used by backend route gates and copied into immutable order/subscription snapshots; renaming one in place could otherwise leave a paid feature disconnected from its protected routes. To introduce a different entitlement, create a separate catalogue entry and handle any route/key migration explicitly.

## Latest billing API test coverage

- School feature and platform routers now expose injectable router factories while retaining their normal production exports. This supports isolated HTTP-level testing without changing production database wiring.
- Added `test/featureBillingApi.test.js` for draft order creation and server-calculated totals, payment amount mismatch/exact match, pending-review transition, SaaS Admin approval/rejection, subscription activation, and expiry-date validation.
- These tests use an in-memory database adapter and actual Express requests. They are not PostgreSQL integration tests and do not validate SQL semantics, database constraints, transaction rollback, or RLS.
- GitHub Actions run 331 completed successfully: JavaScript syntax validation passed and all 29 repository Node tests passed, including five billing lifecycle HTTP tests, four entitlement middleware HTTP tests, and two background-job tenant-context tests. The API tests use an in-memory database adapter; PostgreSQL integration, migration, RLS, and real transaction tests remain outstanding.


## Latest communications feature integration

- Added separate canonical optional-feature keys for `sms_messaging` and `email_messaging`.
- SMS entitlement protects the dedicated SMS API, SMS announcement creation, SMS retries/fallback/status actions, and the SMS channel of combined announcement sending.
- Email entitlement protects email-enabled announcement creation, email test delivery, email send/retry actions, and the email channel of combined announcement sending.
- The in-app announcement feed and announcement creation without external email/SMS delivery remain core functionality. Read-only announcement access is not blocked solely because a delivery subscription expires; delivery actions require the active entitlement.
- Feature registry tests now include both communication keys and their route mappings; they passed in GitHub Actions run 314. No feature catalogue rows were seeded; SaaS Admin must create active entries for the exact keys before schools can order them.


## CI verification — direct pool and destructive script safeguards — 8 December 2026

- GitHub Actions run 407 passed JavaScript syntax validation and the full Node test suite: 73 passed, 0 failed.
- New tests cover production denial for demo seeding, required explicit reset opt-in, multi-tenant schema rejection by the legacy initializer, and explicit legacy initializer opt-in.
- Platform-admin bootstrap now uses one transaction for user lookup, privilege grant, and audit event.
- This CI run does not execute the operational scripts or connect to PostgreSQL. No database, migration, seed, or deployment operation was performed.


## CI verification — transaction client consistency — 8 December 2026

- GitHub Actions run 414 passed JavaScript syntax validation and the full test suite: 74 passed, 0 failed.
- The new test verifies result sheet description queries use the supplied transaction client and current tenant ID when called inside a transaction.
- This is a focused helper test, not a full audit of every transaction callback or a PostgreSQL/RLS integration test.
- No database connection, migration, seed, or deployment was performed.


## CI verification — operational composite tenant relationships — 8 December 2026

- GitHub Actions run 431 passed JavaScript syntax validation and the complete test suite: 82 passed, 0 failed.
- Static tests cover the core and operational composite-FK migration definitions and tenant relationship lists. They do not execute SQL or validate PostgreSQL constraint semantics.
- Teacher removal now clears current class-teacher links and removes the school-specific teacher profile before deleting the school membership. This preserves the intended global user identity and other-school memberships.
- All tenant-integrity migrations remain staged and unexecuted. No database connection, migration, seed, or deployment was performed.


## CI verification — public branding tenant context — 8 December 2026

- GitHub Actions run 448 passed JavaScript syntax validation and the full test suite: 87 passed, 0 failed.
- New tests verify public branding resolves the school globally, then reads settings only inside the resolved school's tenant context; unknown/inactive schools and missing settings fail closed.
- This is mocked context coverage, not a live PostgreSQL/RLS integration test.
- No database, migration, seed, or deployment operation was performed.


## CI verification — tenant-aware upsert targets — 8 December 2026

- GitHub Actions run 463 passed JavaScript syntax validation and the full test suite: 89 passed, 0 failed.
- Static tests verify the seven runtime ON CONFLICT targets now include school_id and align with the staged tenant-scoped business-key constraints.
- These tests do not run the migrations or prove PostgreSQL conflict inference. No database, migration, seed, or deployment operation was performed.


## Tenant key and association audit correction — 8 December 2026

- Tracing the original tenant foundation migration showed that it already converts the `settings`, `report_header`, report-period/fee/signature, grading, admission, education-section, and report annotation primary keys to school-scoped keys. The supplemental migration was therefore narrowed to avoid duplicating or conflicting with that existing work.
- Added staged migration `sql/migrations/20261212_nextech_tenant_association_keys.sql` to convert the remaining compound primary keys on `class_subjects`, `announcement_reads`, `assessment_drafts`, and `term_attendance_records` to include `school_id`.
- Removed an obsolete `announcement_audio` relationship from the operational composite-FK migration because the current schema explicitly retires that table.
- Fixed the manual-number SMS queue upsert to use `ON CONFLICT (school_id, announcement_id, phone)`; both SMS queue paths are now covered by a static test.
- GitHub Actions run 478 passed syntax validation and all 91 automated tests (91 passed, 0 failed). Later changes to the operational migration and supplemental association migration are awaiting their own CI verification.
- All SQL migrations remain staged and unexecuted. PostgreSQL constraint dependencies, existing-row compatibility, and two-school write/read isolation still require disposable-database validation.


## CI verification — tenant association key and migration-reference audit — 8 December 2026

- GitHub Actions run 494 passed JavaScript syntax validation and the complete automated test suite: 93 passed, 0 failed.
- Static coverage now checks the tenant foundation's school-scoped singleton/report keys, the supplemental association-table primary keys, the manual SMS queue's two tenant-aware upserts, and the operational migration's retired-table exclusion.
- The supplemental association migration is ordered after the operational composite foreign-key migration and only changes association-table primary keys. The tenant foundation already handles the configuration and report keys.
- This remains static/source validation. No PostgreSQL database was connected, no SQL migration was executed, and no deployment was performed.


## Destructive script and tenant-query audit — 8 December 2026

- Closed a destructive demo-seeder gap: both `resetDemoData()` and the exported `seedDatabase(client)` now reject a database where `public.schools` exists, even when `ALLOW_DEMO_RESET=true`. The opt-in and production checks run before the reset flow proceeds; the in-transaction seed function repeats the tenant-schema check before any `TRUNCATE`.
- Static review of direct `pool.query` use found only the server's connection health check, the database diagnostic script, and the shared query helper's deliberate global-query path. No application route or background worker directly queries the pool outside tenant-aware helpers.
- Added migration-reference tests confirming that all child and parent tables named by the core and operational composite-FK migrations exist in the legacy schema or tenant foundation. This also guards against reintroducing the retired announcement-audio table.
- GitHub Actions run 504 passed syntax validation and all 96 automated tests (96 passed, 0 failed).
- No seed, reset, database query, migration, or deployment was executed against any user database. The migrations remain staged; PostgreSQL validation is still required.


## Platform identity separation — 8 December 2026

- Added a shared membership guard that prevents an active global platform administrator identity from being assigned a school-admin or teacher membership.
- Applied the guard inside the locked user-creation transaction for both school administrator and teacher creation. School provisioning already had an equivalent platform-admin check.
- Added tests for regular-user allowance, active platform-admin rejection, and guard wiring in both routes.
- GitHub Actions run 513 passed syntax validation and all 99 automated tests (99 passed, 0 failed).
- Existing memberships are not automatically removed or altered. This change only blocks new school membership assignments to active platform administrators.


## Platform identity separation hardening — 8 December 2026

- Active platform-admin identities are now rejected by school login and by per-request school-token revalidation, so previously issued school tokens for a dual-role identity no longer pass authentication.
- School-admin and teacher creation reject active platform-admin identities before creating a new membership.
- The platform-admin bootstrap CLI now requires `ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true`, verifies the multi-tenant schools schema exists, locks the global user row, and refuses accounts that still have any school membership. `.env.example` defaults the flag to false.
- Existing memberships were not automatically changed; no user records were inspected or modified in a database.
- GitHub Actions run 526 passed syntax validation and all 102 automated tests (102 passed, 0 failed).


## Platform administrator bootstrap workflow — 8 December 2026

- The guarded `npm run platform:grant-admin` command now supports either an existing global user with no school memberships, or creation of a new global-only user and platform-admin record in one transaction.
- New global accounts require a name and a minimum 12-character password supplied through `PLATFORM_ADMIN_BOOTSTRAP_PASSWORD` (not a command-line argument), plus the one-time `ALLOW_PLATFORM_ADMIN_BOOTSTRAP=true` opt-in. The command also requires the multi-tenant `schools` schema.
- Existing accounts are locked with `FOR UPDATE`; any school membership blocks platform-admin promotion. User creation, platform role grant, and platform audit record are atomic.
- GitHub Actions run 535 passed syntax validation and all 102 automated tests (102 passed, 0 failed).
- The command has not been executed and no platform account was created.


## Composite foreign-key schema/column audit — 8 December 2026

- Strengthened the migration-reference test to parse the legacy schema and tenant foundation definitions, then verify every child and parent table and column named by the core and operational composite-FK migrations, including the injected `school_id` columns.
- This guards against nonexistent tables/columns in staged DDL, in addition to the retired-table check.
- GitHub Actions run 541 passed syntax validation and all 102 automated tests (102 passed, 0 failed).
- Static verification only; SQL remains unexecuted and PostgreSQL constraint semantics still require a disposable database.


## Background delivery tenant-isolation tests — 8 December 2026

- Added an asynchronous worker test confirming scheduled delivery work captures and re-establishes the originating school context after leaving the request/resumer scope.
- Added a concurrent two-school test confirming identical channel/announcement identifiers do not collide across tenant-scoped running-job keys and each job observes its own school context.
- Existing delivery stores and recipient queries were reviewed: they require a tenant context and include explicit `school_id` predicates on queue reads, status updates, quota counts, and recipient resolution.
- GitHub Actions run 546 passed syntax validation and all 103 automated tests (103 passed, 0 failed).
- These tests use in-process tenant context and mocked/no database access. Real PostgreSQL RLS and two-school provider delivery tests remain outstanding.


## Document Designer PDFKit preview milestone — 8 December 2026

- Added a safe PDFKit fallback for validated one-column schema-v1 templates using text, tables, dividers, and spacers.
- Added a tenant-scoped report-card PDF preview endpoint that uses the official report data assembler and returns an in-memory PDF with `Cache-Control: no-store`. It does not create generated-document history.
- Images and multi-column layouts fail closed; tenant asset storage, full Chromium rendering, and persisted generated-document history remain unfinished.
- GitHub Actions run 560 passed 110 tests, 0 failed. No database or deployment operation was performed.


## Empty-tenant report settings defaults — 8 December 2026

- Fixed the report-settings read endpoint for a newly provisioned or admin-only tenant that has no saved `settings` or `report_header` row. It now returns a calculated academic-year/First-Term default and a safe report-header default without inserting or mutating records.
- Existing school-specific saved settings and report headers remain authoritative.
- Added tests for missing rows, September academic-year rollover, and preservation of saved values.
- GitHub Actions run 567 passed syntax validation and all 113 automated tests (113 passed, 0 failed).
- No database writes, migrations, or deployment were performed.


## Production teacher credential hardening — 8 December 2026

- Removed the shared `teacher123` fallback from production teacher creation. A newly created global teacher identity must receive an explicit password of at least eight characters; the configured fallback remains development-only.
- Existing global users can be added to another school without changing their existing global password. Password hashing now occurs only when a new global teacher identity is inserted.
- Added tests for production password enforcement, development fallback, and explicit-password handling. GitHub Actions run 578 passed 116 tests, 0 failed.
- The existing frontend labels the initial teacher password as optional; production API validation now requires it when a new identity is created. The frontend copy should be aligned in a separate frontend task.


## Tenant context concurrency and RLS setup tests — 8 December 2026

- Added tests for required tenant IDs, same-school nested context, rejection of cross-school context switches, and concurrent asynchronous contexts for two different schools.
- Added static checks that tenant-aware query/transaction helpers use transaction-local `set_config('app.tenant_id', ..., true)`, commit/rollback correctly, and always release pooled connections.
- GitHub Actions run 585 passed syntax validation and all 120 automated tests (120 passed, 0 failed).
- These tests verify AsyncLocalStorage behaviour and source wiring only; they do not replace real pooled-connection and PostgreSQL RLS integration tests.


## Current implementation and verification snapshot — 8 December 2026

- SaaS Administration: separate platform authentication and authorization; school provisioning/list/detail/status/code rotation; membership administration with last-active-admin protection; feature catalogue; payment review and activation; audit history; initial responsive frontend portal. Domain/subdomain resolution, invitations, high-volume pagination, browser E2E and deployment remain incomplete.
- Billing: term-based feature orders, immutable price snapshots, payment-reference submission, manual approval/rejection, entitlement checks for selected modules, tenant-aware expiry service and guarded CLI. Expiry SQL is verified in disposable PostgreSQL, but no recurring scheduler or payment provider is configured; renewal automation is outstanding.
- AI/messaging: announcement/queue tenant scoping and delivery reliability unit tests exist. AI report-card comment generation and provider selection/privacy configuration remain outstanding; provider sandbox/callback reconciliation and durable idempotency remain outstanding.
- End-to-end verification: GitHub Actions run 681 passed 139 unit/API tests and a disposable PostgreSQL 16 integration suite, including actual Express class/student API reads and writes across two schools. The suite exercises legacy backfill, two-school RLS, subscription expiry, school-code login for two memberships, platform login separation, school-route denial for platform tokens, and immediate membership revocation. This is not a complete academic workflow/browser test suite.
- Production deployment: not performed. Cloudflare/Vercel/Neon production setup, secrets, monitoring, backups, rollback and disaster-recovery rehearsal remain release blockers.
