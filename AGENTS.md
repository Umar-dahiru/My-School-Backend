# NEXTECH SMS: project rules

## Stage
- Development only. No school uses the system yet. All data in the current database is test data.
- Do not create separate production/dev databases, Workers or paid services. When I get my first real school, we will plan a separate production environment then. Remind me of this at that time.

## Branches and hosting
- main is for production. It stays untouched and has no hosting until launch.
- The dev branch is where all work is pushed. Render (frontend) and the existing Cloudflare Worker (backend) host the dev branch for testing.
- Merge feature branches into dev first, then delete the feature branch and any preview site.
- Never delete a branch before it is merged.

## Storage
- Photos and profile pictures use Cloudflare KV for now, because I have no card for R2 yet.
- All storage goes through one storage adapter file. The rest of the app never calls KV directly.
- No automatic KV to R2 switch. When I get R2, we plan a one-time migration.
- Photos are private: served only through the Worker, with a staff login or a valid QR token. No public URLs.
- Payment proofs, when introduced, use `currentPrivateFileStorage()` on the existing `STUDENT_PHOTOS` KV binding and `paymentProofStorageKey(schoolId, uploaderId, proofId)`. Store no public URL; the Worker may serve a proof only to the uploader or an administrator of the same school. No R2 or new storage service. The payment-proof upload/retrieval flow is not active yet; legacy feature-order proof routes remain HTTP 410.
- Billing bank name, account name, account number and WhatsApp contact are private Cloudflare Worker variables (`BILLING_BANK_NAME`, `BILLING_ACCOUNT_NAME`, `BILLING_ACCOUNT_NUMBER`, `BILLING_WHATSAPP_NUMBER`). Never commit real bank details or payment-contact data to this public repository.

## Architecture
- Stay on Cloudflare Workers. Workers return small JSON or file responses. No PDF or QR image generation on the Worker.
- Heavy work (resize, compress, QR drawing, PDF building) happens in the browser. Compress photos once in the browser. Never recompress on the server.

## Product
- Tier 3 features are in development: student passport photos, QR verification on result sheets, and profile pictures for staff, admin and parents. For school billing, Tier 3 remains `coming_soon` and unavailable for purchase until the owner explicitly approves launch. Preserve existing quote/payment snapshots; never auto-confirm a pending Tier 3 payment.
- Result sheets use a library of finished templates. Each school section picks one; schools cannot rearrange templates. Color and font customization is postponed. The supplied sample sheets are examples, and the library must support adding many templates. All templates share the same building blocks (header, student details, photo, subject table, summaries, attendance, grade key, comments, QR).
- Keep existing report settings for headings, motto, dates, fees, principal details, signatures and notices. Report templates are fixed layouts; do not expose section visibility controls or add school-level fixed-design settings. Do not expose custom trait or rating-scale editors; existing development ratings and snapshots must be preserved.

- Report templates consume the existing `buildClassReport()` and `reportCardData()` output; do not add a second scoring, grading, ranking or averaging engine. Do not add database fields solely to imitate sample sheets. Missing table values render as a dash and empty header lines are hidden. Cumulative term tables are postponed.
- Phase 0 fixed-layout rule: all four sample templates always render their authored sections, including attendance, performance summary, grade key, both development-domain tables, school summary, comments, signatures and footer. Legacy `report_level_layouts.sections` and `report_card_settings.settings.show` values remain stored for compatibility/history but must not control fixed-template visibility. Do not delete or migrate those saved flags or database columns.
- Only student-photo and verification-QR visibility remain configurable. The school logo is shown whenever one exists; legacy `showLogo` remains stored but is ignored by the report generator. Backend report data remains template-neutral; the browser resolves each student's section template from the current `report_card_settings.settings.designByLevel` value. Historical report-period snapshots must not override the current per-section template selection for preview or PDF downloads.
- Phase 0–5 are recorded as implemented; user-reported manual verification covers result generation, profile pictures and QR verification. Phase 6 and launch-readiness work are tracked in `PROGRESS.md`. Do not mark a phase complete without its listed evidence.
- The frontend CI workflow must run on pushes and pull requests targeting `dev` as well as the existing protected branches.

- Development assessments use the fixed 14-trait master catalog and each report template's declared trait mapping. Existing rating values, legacy keys and historical settings snapshots are preserved; non-master traits are hidden, not deleted. The existing rating scale remains authoritative.
- Grading bands may carry an optional hex colour in the existing JSONB config; missing colours receive best-to-worst defaults. Report totals and class averages are calculated only inside `buildClassReport()`.

- Legacy development trait keys `obedience`, `attentiveness`, `perseverance`, `leadership`, `handwork`, `verbal_expression`, and `coordination` remain hidden and preserved. Do not map or migrate them.
- Grading settings remain unchanged in tier classification for now. Before launch, remind the owner to decide whether grading settings should be Tier 3.
- The Coming King's Academy and Citadel Demo Academy result sheets are sample templates. Both must use shared PDF building blocks and equal-height behaviour/skills tables; the template library must remain easy to extend.

## How to work
- Explain each step briefly before writing code. Keep code minimal, plain syntax, no new dependencies without asking me.
- Ask me before billing changes or deleting things I might still need.
- End every reply with 3 lines: what changed, what is risky, what needs my decision.

- The agent-designed Step 6 report samples are named Classic Green (`classic-green-sample`) and Classic Blue (`classic-blue-sample`). Their template palettes are fixed by the design definition and must not be overwritten by generic report appearance settings.
- Fake School PDF fixtures must derive each summary total, maximum possible score and average from the exact subject rows rendered in that PDF. Keep two-CA and three-CA fixtures independently calculated.

- Step 6 frontend report template library has four sample IDs: `classic-green-sample`, `classic-blue-sample`, `coming-kings-original-sample`, and `citadel-original-sample`. Keep backend report data template-neutral and preserve the shared report data contract; no new database fields for these designs.

## Result sheet layout upgrade
- Frontend report templates now select layout variants while the shared browser PDF renderer owns presentation. Keep backend report data template-neutral.
- Principal name and signature are existing per-section report settings; preserve the existing `reportSettings.levels[section]` response contract. Do not add database fields for template presentation.
- Result sheets must not expose cumulative averages or introduce additional scoring, grading, ranking, or averaging calculations. QR verification remains gated by the existing Tier 3 setting.
- No backend PDF/QR generation, new Workers, databases, or dependencies without the owner's explicit approval.

## Phase 6 and launch-readiness defaults
- `academic_coordinator` remains restricted: read-only GET/HEAD access to `/api/classes`, `/api/sections`, `/api/subjects`, `/api/students`, `/api/assessments`, `/api/assignments`, `/api/attendance`, `/api/term-attendance`, `/api/exam-papers`, `/api/reports`, `/api/results`, `/api/promotions`, `/api/grading-config`, and `/api/school-report` in their active school only. All writes and non-academic endpoints are denied until the owner defines more.
- Payment proofs use the existing private storage adapter backed by KV. No public URLs; serve through the Worker only to the school's admin and the uploader. Do not add R2 or another storage service.
- One global person may hold memberships in multiple schools/roles. A session has one active school and one active role; switching requires choosing the school again. Do not combine roles in one session.
- Auth rate limits use Cloudflare's built-in Rate Limiting API bindings for shared burst caps across Worker isolates in the same Cloudflare location, alongside the existing Express per-isolate windows. Keep the binding names/config in `wrangler.jsonc`; do not add a dependency or new paid service. The binding is approximate/eventually consistent and per location, not a strict worldwide limit; record that limitation.
- Do not rotate secrets or credentials until the owner approves the non-disclosing shared-value report and rotation plan.
- Account-based automatic lockout after repeated wrong passwords remains deferred. The existing in-memory five-attempts-per-minute per-IP login limit is not an account lockout.
- Phase status and evidence live in `PROGRESS.md`; update it after each checklist item and distinguish automated evidence from owner-only browser verification.

## Owner freeze rule
- When the owner says **freeze**, stop all new features, refactors, UI changes and scope expansion. Only bug fixes, tests, security fixes needed to keep existing behavior safe, and the launch checklist are allowed until the owner lifts the freeze.
- Before any Gemini feature is enabled or launched, re-read the current official Gemini API terms, pricing, rate limits, supported regions and data-use policy. Confirm age restrictions and the use of children's/student data with the owner and legal counsel. Never enable Google Cloud Billing or a paid Gemini tier without separate written approval.


## Parent-school chat and local report-comment suggestions (approved scope)

- Parent-school chat is a Tier 2 feature using the canonical `parent_school_chat` key.
- Parent chat access requires an approved parent-to-student link in the same school. Parents may contact the linked child's class teacher or the school office only; no parent-to-parent or student-account chat.
- A teacher may access only conversations addressed to that teacher for an assigned class. School admins handle school-office conversations; they do not have blanket access to teacher conversations. Platform admins have no routine chat access.
- Chat messages are plain text, at most 2,000 characters, stored in Neon with a 90-day retention period. Do not add attachments or message-deletion controls. Every route must be represented in the role/authorization matrix.
- Parent-school chat stages 1–4 are implemented on the existing Worker/Neon/SQLite Durable Object infrastructure. Do not claim full live end-to-end verification until the parent, assigned teacher, office and other-class teacher test flow passes.
- Gemini and all external AI calls remain disabled. Do not send student, parent, class, marks, attendance or behaviour data to any external model or service.
- The local report-comment bank is a separate, offline feature. The owner approved the wording on 31 December 2026, with “below what is expected” retained. It is implemented in React behind a switch that is OFF by default. Preserve independently validated academic, attendance and behaviour categories; omit unavailable parts and do not generate suggestions when marks are missing.


## Parent Portal and Admin Parents scope (31 December 2026)

- Follow docs/PARENT_PORTAL_AUDIT.md in both repositories and the phase order in PROGRESS.md. Work on dev only.
- Parent Portal data must be fetched only for the authenticated parent and approved child links in the selected school. Never expose draft/unpublished results, other families, staff private contact details, or cross-school records.
- Keep parent UI mobile-first, plain-language, low-data and accessible: 360px/390px layouts, 16px minimum text, 44px tap targets, visible focus, no horizontal overflow, explicit loading/empty/error/retry states.
- Admin parent-management routes must be school-scoped and audited. Teacher access, if added, is read-only and limited to parents of students in assigned classes. Platform admins must continue to use existing platform tools.
- Use existing APIs, database tables, storage and entitlements where possible. No new Workers, databases, paid services or dependencies without approval. Do not delete parent/student records or routes used by clients.
- Use only clearly labelled TEST records in the dev database for tests; never use real parent/student data.
- The current schema has no office_admin role and parent_accounts.status is global across schools. These are open product questions in PROGRESS.md; do not invent a role or implement ambiguous disable/enable semantics.
- Add every new or changed parent route to the route authorization matrix and test guessed foreign-school IDs. No claim of completion without Phase E evidence.


## Subscription renewal and expiry rules (owner-approved 31 December 2026)

- Follow docs/SUBSCRIPTION_AUDIT.md, docs/NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md and PROGRESS.md. Keep all work on dev; never touch Git main.
- Compute subscription lifecycle in src/utils/subscriptionLifecycle.js from stored trial/period dates, using Africa/Lagos. Do not add competing status calculations. The lifecycle is trial, active, due_soon (7 days before period end), grace (14 full days after period end, all existing features still work), then read_only.
- Read-only and manual suspension must never lock a school out of its own data. Preserve safe school reads, published results, exports where available, parent published-result reads and public QR verification. Block writes with HTTP 402 and stable top-level error codes; never turn an entitlement denial into HTTP 500.
- Tier 2 and Tier 3 features are paused after the read-only transition. Parents receive “This feature is paused. Contact the school.” Teachers receive “Your school's subscription has ended. Please ask your school admin.” Do not show billing prices to parents or teachers.
- Expiry, downgrade, suspension and plan changes must never delete school data, photos, chat messages, published results or QR verification tokens. A downgrade applies at renewal and changes entitlement only.
- School admins can create invoice/payment-submission records but cannot confirm payments. Only platform admins may confirm, extend trial, change plan, suspend or reactivate; require audit entries and confirmation in the UI.
- Keep invoice price/student-count snapshots immutable. New students after invoice creation are billed in the next term. Bank details and WhatsApp proof contact live in src/config/billingSettings.js, one owner-maintained block. Do not add proof upload or online payment without approval.
- Lifecycle reminders are in-app only on the existing scheduled Worker cron. Brevo Free currently allows 300 email sends/day shared across transactional and marketing; do not consume this quota for lifecycle reminders without explicit owner approval. No new Worker, database, paid service or dependency.
