# Nextech SMS — AI Report Card Comment Generator Design

**Status:** Target AI-assisted workflow; not yet implemented as a complete feature.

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
- Student's approved display name or pseudonymous reference where possible.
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
