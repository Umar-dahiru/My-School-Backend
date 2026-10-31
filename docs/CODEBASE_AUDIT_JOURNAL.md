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
| SEC-001 | Critical | Backend secrets | `.env.live` and `.env.save` were tracked in `main`; both have now been removed from the audit branch and `.gitignore` now excludes `.env.*` except `.env.example`. Their contents were deliberately not opened or copied. Rotate any real credentials because deletion does not erase Git history. | `.env.live`, `.env.save`, `.gitignore` | **Patched on audit branch; credential rotation required** |
| SEC-002 | High | Teacher accounts | Teacher creation accepts an omitted initial password and falls back to the shared `teacher123` value. | `src/config.js`, `src/routes/teachers.js`, `js/teachers.js` | Open |
| DATA-001 | Critical | Assessment persistence | Application grading validation supports configured component maxima, but the current schema still constrains CA fields to 0–20 and Exam to 0–40. PostgreSQL can reject values the API accepts. | `sql/schema.sql`, `src/routes/assessments.js`, `src/routes/results.js`, `src/utils/gradingConfig.js` | Open |
| DATA-002 | Critical | Promotion history | The current promotion code inserts `Repeated` history rows, but the schema check constraint only allows `Promoted` and `Graduated`. Transactions recording repeaters can fail. | `src/routes/promotions.js`, `sql/schema.sql` | Open |
| INT-001 | High | Report evaluations | Frontend calls `/api/report-evaluations`, but backend `main` does not register or implement that route. The implementation is in open Backend PR #4. | `js/reports.js`, backend `src/app.js`, missing `src/routes/reportEvaluations.js` on `main` | Open |
| INT-002 | High | Report layout | Frontend sends `affectiveAssessment` and `psychomotorAssessment` layout keys, but backend `main` does not accept those keys. | `js/reportsettings.js`, `src/routes/reportSettings.js` | Open |
| INT-003 | High | Report settings | Frontend expects a per-level `gradeKeys` object. Backend now returns `gradeKeys` generated from each saved level configuration and retains the legacy `gradeKey` field for compatibility. | `js/reportsettings.js`, `src/routes/reportSettings.js` | **Fixed on audit branch** |
| INT-004 | High | Grading consistency | Dashboard and whole-school PDF grade distributions still use the legacy static grading helper instead of each assessment sheet's saved level configuration. | `src/routes/dashboard.js`, `src/routes/schoolReport.js`, `src/utils/grading.js` | Open |
| INT-005 | High | Approval consistency | Dashboard and whole-school report grade/average queries include assessment records without applying the configured approval policy. | `src/routes/dashboard.js`, `src/routes/schoolReport.js`, `src/utils/approval.js` | Open |
| INT-006 | High | Promotion workflow | Frontend permits zero selected students to mean all repeat, but backend validation on `main` still requires at least one selected student. | `js/promotions.js`, `src/routes/promotions.js` | Open |
| INT-007 | Medium | Promotion workflow | Students with `no_data` recommendations previously started selected. Frontend now preselects only students explicitly recommended for promotion. | `js/promotions.js` | **Fixed on audit branch** |
| INT-008 | Medium | Frontend configuration | The checked-in frontend API base URL points to localhost; the previous Render URL is commented out. The current production API URL has not been verified. | `js/config.js` | Needs deployment URL |
| DATA-003 | Medium | Attendance | Attendance sheet and summary joins now constrain attendance rows to the selected class as well as student/date. | `src/routes/attendance.js` | **Fixed on audit branch** |
| DATA-004 | Medium | Student history | Editing a student's class updates `class_id` directly without recording a class-history entry. Historical class reports can omit a transferred student if they have no assessment record for that session. | `src/routes/students.js`, `src/routes/reports.js` | Needs transfer-rule decision |
| AUTH-001 | Medium | Class-teacher access | Attendance grants access to a designated class teacher, but general class/student/report access checks only subject assignments. A class teacher without a subject assignment cannot access the same class in those workflows. | `src/routes/attendance.js`, `src/utils/access.js`, `src/routes/classes.js`, `src/routes/students.js` | Needs role-rule confirmation |
| REL-001 | Medium | Database retry | Generic `query()` retries all SQL after selected connection failures, including non-idempotent writes. If a write committed but its response was lost, retrying can duplicate the operation. | `src/db.js` | Open |
| PERF-001 | Medium | Import and messaging | Student import and recipient queue creation perform sequential per-row database inserts. At school scale this can create long requests and high database round-trip overhead. | `src/routes/students.js`, `src/services/queues.js` | Open |
| OPS-001 | High | Destructive setup | The seed script truncates school tables and reloads demo data. README warns not to run it on production, but the script itself has no production-environment guard. | `src/scripts/seed.js`, `package.json`, `README.md` | Open |
| TEST-001 | High | Automated testing | Added Node built-in smoke/utility tests and a PostgreSQL schema integration test. Backend CI now runs all syntax checks, applies the schema twice to a temporary PostgreSQL 16 service, runs tests, and checks dependency advisories. | `.github/workflows/*`, `src/tests/*` | **Tests added; database run pending** |

## Additional findings from deeper review


| INT-009 | High | Assessment grading snapshot | Frontend now applies `sheet.gradingConfig` returned by `GET /assessments/sheet`, preserving the immutable snapshot for existing sheets and using the backend-provided config for new sheets. | `js/assessments.js`, `src/routes/assessments.js` | **Fixed on audit branch** |
| DATA-005 | Medium | Grading defaults | Backend fallback defaults and fresh-database seeds now match the frontend reset values: Nursery/Primary 15/15/10 + 60 Exam; JSS/SSS 10/10/10 + 70 Exam. Existing saved DB rows are intentionally not overwritten. | `js/settings.js`, `src/utils/gradingConfig.js`, `sql/schema.sql` | **Fixed for new/fallback configs; existing rows preserved** |
| DATA-006 | Medium | Report attendance | Report-card attendance aggregation now includes the report's class ID, preventing attendance from another class being mixed into the same report. | `src/utils/reportExtras.js`, `src/routes/reports.js` | **Fixed on audit branch** |
| DATA-007 | High | Student/class deletion | Student deletion cascades to assessments, attendance, class history and evaluations. Class deletion checks only current student count, while related attendance/history/exam data can cascade when no assessment FK blocks deletion. | `src/routes/students.js`, `src/routes/classes.js`, `sql/schema.sql` | Needs archive/delete policy |
| DATA-008 | Medium | Subject deletion | Subject deletion checks assessment records but not exam papers; the schema cascades subject deletion to exam papers/questions, assignments and class-subject links. | `src/routes/subjects.js`, `sql/schema.sql` | Open |
| AUTH-002 | Medium | Class-teacher permissions | A designated class teacher can take attendance but is not included in the general class/student/report access helper or teacher class/student list filters. | `src/utils/access.js`, `src/routes/classes.js`, `src/routes/students.js`, `src/routes/attendance.js` | Needs role-rule confirmation |
| DATA-009 | Medium | Promotion recommendation | When a minimum attendance percentage is configured but attendance data is missing, the recommendation now becomes `review` rather than automatic promotion. Completeness across all expected subjects/terms remains a school-policy decision. | `src/routes/promotions.js`, `src/routes/reports.js`, `src/utils/promotionRule.js` | **Missing-attendance case fixed; session completeness pending policy** |
| DATA-010 | Medium | Class/subject consistency | Class-level changes and subject-level/status changes do not revalidate existing class-subject links, electives or teacher assignments. Assignments can also be created for inactive classes/subjects or subjects not offered by the class. | `src/routes/classes.js`, `src/routes/subjects.js`, `src/routes/assignments.js` | Open |
| DATA-011 | Medium | Student transfers | Student edit can change `class_id` directly without a transfer/history record; promotion also does not revalidate a student's elective against the destination class. | `src/routes/students.js`, `src/routes/promotions.js`, `sql/schema.sql` | Needs transfer policy |
| AUTH-003 | Medium | Session revocation | Logout only writes an activity log, and password changes/resets do not invalidate existing JWTs. A copied token remains usable until expiry unless the account is disabled. | `src/routes/auth.js`, `src/routes/teachers.js`, `src/middleware/auth.js` | Open |
| REL-002 | Medium | Reverse-proxy rate limiting | Express does not configure `trust proxy`; on a reverse-proxy host, login rate limiting may see the proxy IP rather than each user's IP. Verify hosting behaviour before changing this setting. | `src/app.js`, `src/routes/auth.js` | Deployment verification |
| PERF-002 | Medium | PDF/ZIP generation | ZIP generation compresses synchronously and builds the full archive in memory. School-wide report ZIP generation also buffers each PDF; large downloads can block the event loop and increase memory use. | `src/utils/zipWriter.js`, `src/utils/pdfBuffer.js`, `src/routes/reports.js` | Open |
| PERF-003 | Medium | Student import | Bulk import permits up to 2,000 rows but inserts accepted students one row/query at a time inside the transaction. | `src/routes/students.js` | Open |
| OPS-002 | Medium | Branding | Fallback page title and login branding still contain the older SmartSchool/Ibnu Abbas naming. The database branding may override it, but fallback branding remains inconsistent. | `index.html`, `pages/login.html`, `js/brand.js`, `src/server.js`, `package.json` | Needs final official wording |

## Further workflow and report-card findings


| LOGIC-001 | High | Assessment workflow | Legacy `PUT /assessments/bulk` writes directly to official `assessments` while leaving its sheet in `draft`; it also accepts a subset of eligible students. Current frontend uses the draft/submit workflow, so this legacy endpoint can bypass submission/completion checks if called directly. | `src/routes/assessments.js`, `src/routes/results.js`, `src/utils/approval.js` | Open |
| DATA-012 | Medium | Report grading snapshot | Report PDF uses one grading configuration (the first available subject-sheet snapshot) for the whole card, while individual subject grades can be calculated from different sheet snapshots. If settings change mid-term, the printed maximum marks and grade key may not match every subject row. | `src/routes/reports.js`, `src/utils/reportPdf.js`, `src/routes/assessments.js` | Needs grading-freeze policy |
| FEAT-001 | Medium | Report-card data | No student passport/photo field, upload workflow, or photo rendering was found in the current repositories. | `sql/schema.sql`, `src/routes/students.js`, `js/students.js`, `src/utils/reportPdf.js` | Confirm whether still required |
| FEAT-002 | Low | Report-card comments | Layout offers an assistant class-teacher comment/signature section and PDF code reads assistant-teacher fields, but no corresponding persisted fields or entry workflow were found. | `js/reportsettings.js`, `src/routes/reportSettings.js`, `src/utils/reportPdf.js`, report-evaluation feature branch | Open |
| DATA-013 | Medium | Admission number uniqueness | API pre-check is case-insensitive, but database uniqueness is on the raw `admission_no` value. Concurrent requests using different letter casing can bypass the pre-check and both satisfy the case-sensitive unique constraint. | `src/routes/students.js`, `sql/schema.sql` | Open |
| DATA-014 | Medium | Class/subject deletion | Class deletion checks only current students; subject deletion checks only assessment rows. Related historical attendance, class history, exam papers/questions, class-subject links and teacher assignments may cascade. | `src/routes/classes.js`, `src/routes/subjects.js`, `sql/schema.sql` | Open |

## CI, readiness and delivery findings


| TEST-002 | High | Backend CI triggers | The backend syntax workflow currently triggers on pushes only to the feature branch and on pull requests targeting `feature/report-card-refinement`; it does not run for pull requests targeting `main` or pushes to `main`. | `.github/workflows/node-check.yml` on feature branch | Open |
| TEST-003 | Medium | Frontend CI coverage | Frontend syntax workflow checks only eight named JavaScript files instead of every JavaScript module in the repository. | `.github/workflows/grading-syntax.yml` | Open |
| OPS-003 | Medium | Health/readiness | `/api/health` reports process status only. It does not check database readiness after startup, so a database outage after boot can still appear healthy to a host health check. | `src/app.js`, `src/server.js` | Open |
| PERF-004 | Medium | Announcement queueing | Announcement recipient queues insert email/SMS recipients sequentially. Queue creation for a large school-wide announcement can take many database round trips; announcement creation and queueing are not one atomic operation. | `src/services/queues.js`, `src/routes/announcements.js` | Open |

## Authorization findings


| AUTH-004 | High | Academic-year access control | Teacher assignment rows store `academic_year`, but `canTeach`, `canViewClass`, `canTakeAttendance`, class/student lists and `/assignments/mine` filter only by `status='active'`. A teacher's old active assignment can continue granting access to current class data in later sessions. | `src/utils/access.js`, `src/routes/classes.js`, `src/routes/students.js`, `src/routes/assignments.js`, `src/routes/attendance.js`, assessment/report routes | Needs year-scoped access policy |

## Database migration management


| OPS-004 | Medium | Database migrations | `npm run migrate` executes only `sql/schema.sql`; it does not discover or apply files under `sql/migrations/`. There is no migration-version table, so incremental SQL files can be missed unless manually applied. | `src/scripts/migrate.js`, `sql/migrations/*`, `package.json` | Open |

## Spreadsheet parser security


| SEC-003 | High | Spreadsheet import | Frontend previously loaded SheetJS `xlsx` 0.18.5, affected by prototype-pollution CVE-2023-30533 and ReDoS CVE-2024-22363. The three import pages now reference the official 0.20.3 browser build on the audit branch. | `pages/students.html`, `pages/attendance.html`, `pages/assessments.html` | **Patched on audit branch; browser import testing pending** |

References: [GHSA-4r6h-8v6p-xvw6](https://github.com/advisories/GHSA-4r6h-8v6p-xvw6), [GHSA-5pgg-2g8v-p4x9](https://github.com/advisories/GHSA-5pgg-2g8v-p4x9), [SheetJS official browser installation](https://docs.sheetjs.com/docs/getting-started/installation/standalone/).


## Backend PR #4 reconciliation

The report-card workflow changes from the conflicted `feature/report-card-workflows` branch have been reconciled onto `audit/full-codebase-review` from current `main`, rather than merging the divergent commit history. File comparison confirmed:
- `sql/schema.sql` on the feature branch contained the full current `main` schema plus the new migration changes.
- `src/routes/assessments.js`, `src/routes/results.js`, and `src/utils/gradingConfig.js` were identical to current `main`; they were not overwritten.
- The only changes copied into existing files were the report-evaluation route registration, zero-selection promotion validation, evaluation layout keys, evaluation data in class reports, evaluation layout defaults, and PDF rating panels.
- The new `src/routes/reportEvaluations.js` and backend workflow were added.
- The original PR #4 remains open and unmerged. This audit branch is the clean reconciliation path; it has not been merged to `main`.

The copied schema contains an older 0–10/70 score-constraint migration block followed later by the new 0–100 block. The final constraints are correct, but the earlier redundant block should be removed before release to avoid dropping/recreating the same constraints twice on every schema run.

## Backend dependency audit


| SEC-004 | High | Backend dependencies | Upgraded Zod to 4.6.7, Nodemailer to the patched 10.3.1 lockfile version, and compatible transitive dependencies. Removed nodemon in favour of Node's built-in watch mode. GitHub Actions now reports **0 vulnerabilities**. | `package.json`, `package-lock.json`, backend CI | **Fixed and verified** |

Audit run: [Backend JavaScript checks — run 41227902464](https://github.com/Umar-dahiru/My-School-Backend/actions/runs/41227902464). The run reported 6 vulnerabilities (4 moderate, 2 high); full advisory details are in the workflow log.


## Fixes prepared on the audit branches

- Reconciled the report-evaluation workflow from Backend PR #4 onto the clean audit branch.
- Removed tracked backend environment files from the audit branch and strengthened ignore rules.
- Upgraded the browser spreadsheet parser to SheetJS 0.20.3 in all three import pages.
- Upgraded backend Zod to 4.6.7 and updated Zod 4 date/record schema usage.
- Removed nodemon and changed the development command to Node's built-in watch mode.
- Backend CI has passed all five smoke/utility tests and reports zero dependency vulnerabilities. A PostgreSQL 16 schema integration test and repeat-migration check have now been added; their latest run is pending.
- Frontend full-JavaScript syntax workflow passed on the audit branch.
- Fixed the assessment grading-snapshot display, report-settings grade-key response, no-data promotion preselection, missing-attendance promotion review, and class-scoped attendance aggregations.
- Removed the redundant old 0–10/70 schema constraint block; the later 0–100 checks are now the single final constraint definition.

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
