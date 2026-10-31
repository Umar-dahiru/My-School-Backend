# Ibno Abbas School Management System — Codebase Audit Journal

**Audit started:** 2026-10-31  
**Scope:** Frontend and backend repositories, including API/database integration  
**Working branches:** `audit/full-codebase-review` in both repositories  
**Safety rule:** No changes are being made directly to `main`. Fixes will be committed to the audit branches and reviewed before merge.

## Repository baseline

| Repository | Branch audited | Baseline commit |
|---|---|---|
| `Umar-dahiru/My-school-frontend` | `main` | `6f6254ac8bbb07470e17eab301d73b2083515a3d` |
| `Umar-dahiru/My-School-Backend` | `main` | `2fdd79d87395fd42c56cfe679cb53f7a1b32bf1f` |

Initial inventory: 61 frontend files and 80 backend files. No test files or test directories were found in either repository.

## Confirmed findings

| ID | Severity | Area | Finding | Affected files | Status |
|---|---|---|---|---|---|
| SEC-001 | Critical | Backend secrets | `.env.live` and `.env.save` are tracked in the backend repository. Their contents were deliberately not opened or copied. Treat any real credentials in them as exposed; rotate them. | `.env.live`, `.env.save`, `.gitignore` | Open |
| SEC-002 | High | Teacher accounts | Teacher creation accepts an omitted initial password and falls back to the shared `teacher123` value. | `src/config.js`, `src/routes/teachers.js`, `js/teachers.js` | Open |
| DATA-001 | Critical | Assessment persistence | Application grading validation supports configured component maxima, but the current schema still constrains CA fields to 0–20 and Exam to 0–40. PostgreSQL can reject values the API accepts. | `sql/schema.sql`, `src/routes/assessments.js`, `src/routes/results.js`, `src/utils/gradingConfig.js` | Open |
| DATA-002 | Critical | Promotion history | The current promotion code inserts `Repeated` history rows, but the schema check constraint only allows `Promoted` and `Graduated`. Transactions recording repeaters can fail. | `src/routes/promotions.js`, `sql/schema.sql` | Open |
| INT-001 | High | Report evaluations | Frontend calls `/api/report-evaluations`, but backend `main` does not register or implement that route. The implementation is in open Backend PR #4. | `js/reports.js`, backend `src/app.js`, missing `src/routes/reportEvaluations.js` on `main` | Open |
| INT-002 | High | Report layout | Frontend sends `affectiveAssessment` and `psychomotorAssessment` layout keys, but backend `main` does not accept those keys. | `js/reportsettings.js`, `src/routes/reportSettings.js` | Open |
| INT-003 | High | Report settings | Frontend expects a per-level `gradeKeys` object, while backend returns a singular `gradeKey` generated from the legacy static grading helper. | `js/reportsettings.js`, `src/routes/reportSettings.js` | Open |
| INT-004 | High | Grading consistency | Dashboard and whole-school PDF grade distributions still use the legacy static grading helper instead of each assessment sheet's saved level configuration. | `src/routes/dashboard.js`, `src/routes/schoolReport.js`, `src/utils/grading.js` | Open |
| INT-005 | High | Approval consistency | Dashboard and whole-school report grade/average queries include assessment records without applying the configured approval policy. | `src/routes/dashboard.js`, `src/routes/schoolReport.js`, `src/utils/approval.js` | Open |
| INT-006 | High | Promotion workflow | Frontend permits zero selected students to mean all repeat, but backend validation on `main` still requires at least one selected student. | `js/promotions.js`, `src/routes/promotions.js` | Open |
| INT-007 | Medium | Promotion workflow | Students with `no_data` recommendations are initially checked for promotion; they should require an explicit decision rather than being preselected by default. | `js/promotions.js` | Open |
| INT-008 | Medium | Frontend configuration | The checked-in frontend API base URL points to localhost; the previous Render URL is commented out. The current production API URL has not been verified. | `js/config.js` | Needs deployment URL |
| DATA-003 | Medium | Attendance | Attendance sheet and summary joins match by student and date but omit the requested class ID. A student transferred between classes can have attendance from another class included. | `src/routes/attendance.js` | Open |
| DATA-004 | Medium | Student history | Editing a student's class updates `class_id` directly without recording a class-history entry. Historical class reports can omit a transferred student if they have no assessment record for that session. | `src/routes/students.js`, `src/routes/reports.js` | Needs transfer-rule decision |
| AUTH-001 | Medium | Class-teacher access | Attendance grants access to a designated class teacher, but general class/student/report access checks only subject assignments. A class teacher without a subject assignment cannot access the same class in those workflows. | `src/routes/attendance.js`, `src/utils/access.js`, `src/routes/classes.js`, `src/routes/students.js` | Needs role-rule confirmation |
| REL-001 | Medium | Database retry | Generic `query()` retries all SQL after selected connection failures, including non-idempotent writes. If a write committed but its response was lost, retrying can duplicate the operation. | `src/db.js` | Open |
| PERF-001 | Medium | Import and messaging | Student import and recipient queue creation perform sequential per-row database inserts. At school scale this can create long requests and high database round-trip overhead. | `src/routes/students.js`, `src/services/queues.js` | Open |
| OPS-001 | High | Destructive setup | The seed script truncates school tables and reloads demo data. README warns not to run it on production, but the script itself has no production-environment guard. | `src/scripts/seed.js`, `package.json`, `README.md` | Open |
| TEST-001 | High | Automated testing | Neither repository contains test files. Frontend CI checks syntax for selected files only; backend syntax workflow exists on the open feature PR, not current `main`. No DB integration tests are present. | `.github/workflows/*`, both repositories | Open |

## Existing checks observed

- Frontend workflow on current `main`: passed. It is a syntax check, not an end-to-end test.
- Backend syntax workflow on feature branch `feature/report-card-workflows`: passed. It does not validate database behaviour.
- Backend PR #4 remains open and merge-conflicted. Its patch contains some of the fixes above, but it must be reconciled with the already-merged changes on `main`; do not merge the feature branch wholesale.

## Important boundaries

- The live database has not been queried or inspected from this audit. Repository schema and production schema may differ.
- The production API URL and live deployment have not been verified.
- No secrets were opened, copied, or included in this journal.
- No code files have been changed yet; only this journal is being added to the audit branch.
- No deployment, database migration, merge, or force-push has been performed.

## Next audit passes

1. Finish route-by-route backend authorization and data-integrity review.
2. Finish frontend page/module, form validation, API payload, and responsive-flow review.
3. Compare all remaining Backend PR #4 file changes against current `main`.
4. Review report-card PDF layout and ZIP generation, email/SMS delivery, attendance, exams, student imports, and deletion/archival behaviour.
5. Implement confirmed fixes on audit branches, add automated tests, run syntax and database-backed checks where possible.
6. Update this journal with each fix, commit, test result, and unresolved decision.
