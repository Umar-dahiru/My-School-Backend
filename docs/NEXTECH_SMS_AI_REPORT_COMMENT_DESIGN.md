# Nextech SMS — AI Report Card Comment Generator Design

**Status:** Gemini provider foundation, staged tenant schema, and authenticated AI report-comment draft/approval APIs are implemented on the `testing` branch. Official report-card write-through and frontend workflow remain outstanding.

## 1. Purpose

Assist teachers by drafting report-card narrative comments from approved academic context. The feature reduces repetitive writing while keeping the teacher responsible for the final comment.

## 2. Non-negotiable boundaries

AI output is a draft only. It must never:
- Change marks, totals, grades, or rankings.
- Approve or publish a result.
- Change attendance.
- Decide promotion or graduation.
- Replace teacher judgement or school policy.
- Be written directly into an official report without explicit teacher approval.

## 3. Input context

Only send the minimum information needed to draft the comment:
- A de-identified internal reference for draft linkage only; never send a student name, admission number, or other direct identifier to the free-tier provider.
- Education level/class and term.
- Approved subject performance summaries or development ratings.
- Teacher-selected strengths and areas for improvement.
- School-approved language, tone, and length settings.

Do not send unrelated guardian contact details, addresses, sensitive personal data, or the full student record.

The backend must verify that the teacher has access to the student and that the academic context belongs to the authenticated school.

## 4. Workflow

1. Teacher opens an authorized student's report.
2. Teacher selects the comment type (overall, subject, development, or attendance context if approved).
3. Backend assembles permitted context from the tenant-scoped data store.
4. AI generates a draft with a configured prompt/model version.
5. Backend validates output length, format, and policy.
6. Teacher reviews, edits, regenerates, or discards the draft.
7. Teacher explicitly approves the final comment.
8. Only the approved comment is stored in the official report workflow.
9. Audit metadata records the author/approver, timestamp, and model/prompt version where appropriate.

## 5. Proposed data model

- `ai_comment_drafts`: school ID, student ID, class ID, academic year, term, comment type, draft text, model/prompt version, input provenance, created by, created at, status.
- `ai_comment_approvals`: school ID, draft ID, final approved text, approved by, approved at, edit flag.
- `ai_feature_settings`: school ID, enabled state, language/tone/length policy, retention setting, allowed roles.
- `ai_usage_events`: school ID, user ID, feature key, request status, token/usage metrics if available, provider/model reference, timestamp.

Store the minimum necessary context. Apply tenant-aware foreign keys and access rules.

## 6. Proposed API surface

- `POST /api/ai/report-comments/draft`
- `GET /api/ai/report-comments/:id`
- `PUT /api/ai/report-comments/:id`
- `POST /api/ai/report-comments/:id/regenerate`
- `POST /api/ai/report-comments/:id/approve`
- `DELETE /api/ai/report-comments/:id`

These are proposed endpoints, not current API routes.

## 7. Human approval and audit

- Only an authorized teacher or designated academic approver may approve.
- The teacher must see the exact final text before approval.
- Any edit after generation must be preserved as the final approved text.
- Approval must be explicit; opening a draft is not approval.
- Regeneration creates a new draft revision or version.
- Discarded drafts must not appear in official reports.
- Official reports use only the approved final comment.

## 8. Safety, privacy, and quality

- School-level opt-in and feature entitlement checks.
- Tenant-scoped data retrieval and storage.
- Data minimization and documented provider retention terms.
- Do not infer sensitive characteristics or diagnose health/learning conditions.
- Avoid humiliating, discriminatory, or deterministic language.
- Validate that comments are grounded in supplied performance context.
- Provide teacher edit/reject controls.
- Record model and prompt version for traceability.
- Apply rate limits and usage budgets.
- Provide a manual writing fallback if the AI provider is unavailable.

## 9. Acceptance tests

- Teacher cannot draft or view comments for a student outside assigned/authorized classes.
- School A cannot access School B drafts or approvals.
- AI output cannot change any score or grade record.
- A draft never appears in an official report before approval.
- Teacher edits are retained as the final approved wording.
- Discarded and unapproved drafts remain excluded from report output.
- Sensitive fields not included in the allowed context are never sent to the provider.
- Provider outage does not block manual report comments.


## 10. Approved free AI provider strategy — 8 December 2026

### Provider and cost boundary

- Gemini is the only initial hosted AI provider.
- The backend pins requests to `gemini-3.8-flash`, currently listed by Google's Gemini Developer API pricing page as available on the Free tier.
- The application must not select paid-only models, switch to a paid tier, or silently fall back to another provider/model.
- When the free quota is exhausted, return a controlled unavailable/quota response and preserve the manual teacher-comment workflow.
- Do not enable paid billing on the Google AI project used for this integration. Free-tier availability and quotas are controlled by Google and may change; verify the official pricing/rate-limit page before changing the pinned model.
- API key is a server-side secret (`GEMINI_API_KEY`) and must never be sent to the browser, committed to Git, or included in logs.

Official references:
- Gemini API pricing: https://ai.google.dev/gemini-api/docs/pricing
- Gemini API key setup: https://ai.google.dev/gemini-api/docs/api-key

### Free-tier privacy restriction

Google's published Free-tier terms state that submitted content may be used to improve Google products. Therefore, the free tier must not receive identifiable or confidential student records. Before enabling the feature for a school:
- Obtain explicit school opt-in and complete the applicable privacy/consent review.
- Send only a minimized, de-identified academic summary needed for the requested comment.
- Never send student names, admission numbers, dates of birth, guardian details, addresses, phone numbers, credentials, health information, or the complete student record.
- Do not send raw report cards, database rows, uploaded files, or attachments.
- If a safe de-identified context cannot be assembled, do not call the provider; use manual comment entry.

### Current backend foundation

Implemented on the `testing` branch:
- A Gemini provider adapter using the server-side API key header.
- A strict model allowlist for `gemini-3.8-flash`.
- AI disabled by default; explicit `AI_ENABLED=true` and a server-side key are required.
- Bounded output tokens and request timeout.
- Controlled quota/provider errors; no paid or alternate-provider fallback.
- A strict report-comment context schema that rejects unexpected fields, including student identity fields.
- A versioned prompt that instructs the model to produce a draft only, grounded in supplied academic facts.

Implemented API and persistence workflow on `testing`:
- School administrator opt-in/opt-out with explicit acceptance of the Gemini Free-tier data-use notice and a versioned policy acknowledgement.
- Active `ai_assistant` subscription enforcement on the AI route group.
- Tenant-scoped class and student-period authorization; teacher access is checked against current class assignments.
- Server-side academic context assembly from recorded assessment results. Student identifiers, names, admission numbers, guardian data, and raw student records are not sent to Gemini.
- Persistent draft creation, listing, viewing, teacher editing, regeneration as a new draft, explicit approval, and discard.
- Approval stores the exact final text, approver, timestamp, and whether the teacher edited it. In the same database transaction, it upserts `report_head_teacher_comments` for the matching school/student/class/year/term; the report builder now displays this approved text as the Head Teacher's Comment and falls back to the existing deterministic comment when no saved comment exists.
- Usage-event logging, a serialized per-school monthly request cap (default 50), and shared platform-wide atomic Gemini request buckets (default 10/minute and 100/day). The global counter table contains no school/user identifiers and has a dedicated forced-RLS policy. These are Nextech safety caps, not Google's quota figures; tune them below the actual Google AI Studio project limits. Provider 429 responses still fail closed.
- API tests cover school opt-in enforcement, de-identified academic context, and rejection of unexpected client-supplied student fields.

Still outstanding:
- Browser-level E2E testing of the frontend AI workflow; the UI is implemented on `My-school-frontend:testing-environment` and its syntax CI passed, but it has not been tested against a deployed backend.
- Live provider smoke test after the owner supplies a server-side key and explicitly enables AI.
- Controlled staging deployment of the backend branch and additive migrations after explicit release approval.

No API key was added, no live Gemini request was made, no staged database migration was executed, and no existing school database or production deployment was changed.


### Additional implementation — tenant persistence and optional entitlement

- Registered the optional SaaS feature key `ai_assistant` for `/api/ai`.
- Added staged schema for `ai_feature_settings`, `ai_comment_drafts`, `ai_comment_approvals`, and `ai_usage_events`.
- All four tables have forced tenant RLS. Drafts use composite same-school foreign keys to students/classes; approvals use a composite same-school foreign key to drafts.
- The schema stores generated draft text, approval text and actor/time, provider/model/prompt version, a SHA-256 context fingerprint, and usage metadata. It does not store API keys or raw prompts.
- School AI activation requires explicit opt-in metadata and is separate from the SaaS feature entitlement.
- The migrations remain staged and have not been run against any school or production database. The API routes, shared minute/day quota buckets, report-card write-through, and frontend controls are implemented on their isolated development branches; live deployment and browser/provider E2E remain outstanding.


### Shared global quota protection — 8 December 2026

- Added staged migration `20261215_nextech_ai_platform_quota.sql` with a global Gemini bucket table keyed by provider, model, minute/day bucket, and UTC bucket start.
- Global counters are shared across all schools and API instances. The table contains no school IDs or user IDs.
- Forced RLS requires the dedicated transaction-local `app.ai_quota_context` flag. This flag does not grant access to tenant-owned school tables; tenant RLS still requires `app.tenant_id`.
- Each AI request reserves both a global minute bucket and a global day bucket atomically before calling Gemini. A denied reservation rolls back the partial reservation and returns a controlled 429 without invoking the provider.
- Default Nextech safety caps are 10 requests/minute and 100/day. They are configurable and must be tuned below the live quota assigned to the Google AI Studio project; they are not Google's published limits.
- Backend GitHub Actions run 806 passed all 157 unit/API tests and disposable PostgreSQL 16 migration/RLS integration. The integration uses the real AI router and database with an injected fake provider; it verifies entitlement/opt-in gates, de-identified prompts, persisted draft approval, report-card write-through, global quota buckets, usage records, and cross-tenant denial.
