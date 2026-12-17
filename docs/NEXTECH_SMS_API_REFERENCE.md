# Nextech SMS API Reference

**Source of truth:** Express route registrations in `src/app.js` and `src/routes/*.js` on `main`.  
**Status:** Endpoint inventory extracted from the current route source. Request/response schemas and authorization conditions must be confirmed in each handler before client integration.

## 1. Base URL and authentication

The API base path is `/api`.

Public routes:
- `GET /` — service health response (root path, outside `/api`).
- `GET /api/health` — API health response.
- `POST /api/auth/login` — school member login.
- `POST /api/auth/platform-login` — platform administrator login.
- `GET /api/public/branding` — legacy public branding endpoint.
- `GET /api/public/logo` — legacy public logo endpoint.

School-protected routes require a valid Bearer JWT and an active school membership. The global middleware in `src/app.js` applies `authenticate` and `requireSchoolMembership` to the authenticated `/api` route tree.

The token must be issued for the selected school membership. Do not use a client-supplied school ID to authorize access.

## 2. Authentication

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/login` | Sign in with school code, email, and password |
| POST | `/api/auth/platform-login` | Sign in to the separate platform-admin area |
| GET | `/api/auth/me` | Read current authenticated identity |
| PATCH | `/api/auth/language` | Update preferred language |
| POST | `/api/auth/logout` | Logout endpoint |
| POST | `/api/auth/change-password` | Change current account password |

School login request fields: `schoolCode`, `email`, `password`. Platform login uses `email` and `password` only.

## 3. School profile and branding

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/public/branding` | Read school branding for login |
| GET | `/api/public/logo` | Retrieve school logo image |
| GET | `/api/settings` | Read school settings |
| PUT | `/api/settings` | Update school settings |

**Multi-tenant blocker:** the current public branding/logo routes read a global settings row. They must be changed to resolve a school explicitly before a multi-school deployment.

## 4. Dashboard and overview

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/dashboard/` | Authenticated school dashboard data |
| GET | `/api/overview/attention` | Attention/summary indicators (Tier 3 analytics feature) |
| GET | `/api/overview/coverage` | Coverage summary (Tier 3 analytics feature) |

The dashboard endpoint returns its JSON object directly (not inside a `data` wrapper). Its common fields are:

- `stats`: role-scoped counts for students, classes, subjects, and assessments; administrators also receive teacher count.
- `gradeDistribution`: array of `{ grade, count }` values for the current academic session and term.
- `recentActivities`: recent activity rows with `userName`, `action`, `details`, and `createdAt`.
- `recentAssessments`: recent score rows with `studentName`, `className`, `subjectName`, `total`, and `updatedAt`.
- Administrator-only chart and attention fields: `studentsByLevel` (`level`, `count`), `studentsByGender` (`gender`, `count`), `studentsByClass` (`id`, `className`, `count`; enrolment counts grouped by active class), and `attention`.
- Teacher-only field: `assignments` with `className` and `subjectName`.

The announcements list is a different response contract: `GET /api/announcements/` returns `{ data, total, page, limit }`. Do not apply that wrapper assumption to the dashboard endpoint.

## 5. Students

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/students/` | List/filter students |
| GET | `/api/students/last-admission` | Get latest admission number |
| GET | `/api/students/:id` | Read one student |
| POST | `/api/students/` | Create student |
| PUT | `/api/students/:id` | Update student |
| DELETE | `/api/students/:id` | Delete student |
| POST | `/api/students/import` | Import students |

## 6. Teachers and school administrators

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/teachers/` | List school teachers |
| GET | `/api/teachers/:id` | Read teacher profile and workload |
| POST | `/api/teachers/` | Add teacher membership/profile |
| PUT | `/api/teachers/:id` | Update school-specific teacher profile |
| PATCH | `/api/teachers/:id/status` | Change teacher membership status |
| POST | `/api/teachers/:id/reset-password` | Currently returns a conflict; school admins cannot reset a global password |
| DELETE | `/api/teachers/:id` | Remove teacher from this school only |

 
**Teacher password handling:** For a newly created global teacher identity, production requests must include an explicit password of at least 8 characters. The shared `DEFAULT_TEACHER_PASSWORD` fallback is development-only. Adding an existing global user to another school does not change that user's global password.
| GET | `/api/admins/` | List school administrators |
| POST | `/api/admins/` | Add school administrator |
| PATCH | `/api/admins/:id/status` | Change school-admin membership status |
| DELETE | `/api/admins/:id` | Remove school-admin membership |

## 7. Classes, subjects, and assignments

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/classes/` | List classes |
| GET | `/api/classes/:id` | Read class |
| POST | `/api/classes/` | Create class |
| PUT | `/api/classes/:id` | Update class |
| PUT | `/api/classes/:id/subjects` | Replace/update class subjects |
| GET | `/api/classes/:id/subjects` | Read class subjects |
| DELETE | `/api/classes/:id` | Delete class |
| GET | `/api/sections/` | List this school's configured education sections and section settings |
| POST | `/api/sections/` | Create a school section |
| PUT | `/api/sections/:id` | Rename, reorder, activate/deactivate, or update section policies and grading configuration |
| GET | `/api/subjects/` | List subjects |
| GET | `/api/subjects/:id/classes` | Read classes using a subject |
| POST | `/api/subjects/` | Create subject |
| PUT | `/api/subjects/:id` | Update subject |
| DELETE | `/api/subjects/:id` | Delete subject |
| GET | `/api/assignments/mine` | List current teacher's assignments |
| GET | `/api/assignments/` | List assignments |
| POST | `/api/assignments/` | Create assignments |
| PATCH | `/api/assignments/:id` | Update assignment |
| DELETE | `/api/assignments/:id` | Delete assignment |

## 8. Assessments and examinations

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/assessments/` | List/filter assessments |
| GET | `/api/assessments/sheet` | Read assessment sheet |
| PUT | `/api/assessments/bulk` | Save assessment scores in bulk |
| GET | `/api/exam-papers/` | List exam papers |
| GET | `/api/exam-papers/zip` | Export exam papers as ZIP |
| GET | `/api/exam-papers/:id` | Read exam paper |
| POST | `/api/exam-papers/` | Create exam paper |
| PUT | `/api/exam-papers/:id` | Update exam paper |
| POST | `/api/exam-papers/:id/submit` | Submit exam paper |
| POST | `/api/exam-papers/:id/reopen` | Reopen exam paper |
| DELETE | `/api/exam-papers/:id` | Delete exam paper |
| GET | `/api/exam-papers/:id/pdf` | Download exam paper PDF |

## 9. Attendance and promotion

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/attendance/classes` | List classes available for attendance |
| GET | `/api/attendance/sheet` | Read daily attendance sheet |
| PUT | `/api/attendance/bulk` | Save daily attendance |
| GET | `/api/attendance/summary` | Read attendance summary |
| POST | `/api/attendance/requests` | Request attendance edit permission |
| GET | `/api/attendance/requests` | List attendance edit requests |
| PATCH | `/api/attendance/requests/:id` | Approve/reject attendance edit request |
| GET | `/api/term-attendance/sheet` | Read term attendance sheet |
| PUT | `/api/term-attendance/sheet` | Save term attendance sheet |
| POST | `/api/term-attendance/submit` | Submit term attendance |
| PATCH | `/api/term-attendance/review` | Review term attendance |
| GET | `/api/promotions/classes/:classId` | Read promotion candidates for class |
| POST | `/api/promotions/promote` | Promote selected students |
| POST | `/api/promotions/graduate-level` | Graduate selected students |

## 10. Results and reports

| Method | Path | Purpose |
|---|---|---|
| PUT | `/api/results/draft` | Save result draft |
| POST | `/api/results/submit` | Submit results |
| POST | `/api/results/review` | Review/approve results |
| POST | `/api/results/correct` | Record result correction |
| GET | `/api/results/status` | Read result status |
| GET | `/api/results/corrections` | List result corrections |
| GET | `/api/reports/class/:classId/development` | Read class development assessments |
| PUT | `/api/reports/class/:classId/development` | Save class development assessments |
| GET | `/api/reports/class/:classId/students` | List students for class report |
| GET | `/api/reports/class/:classId/head-teacher` | Read head-teacher report data |
| PUT | `/api/reports/class/:classId/head-teacher` | Save head-teacher report data |
| GET | `/api/reports/class/:classId` | Read class report |
| GET | `/api/reports/student/:id` | Read student report |
| GET | `/api/reports/class/:classId/pdf` | Download class report PDF |
| GET | `/api/reports/student/:id/pdf` | Download student report PDF |
| GET | `/api/reports/class/:classId/zip` | Download class reports ZIP |
| GET | `/api/reports/school/zip` | Download school reports ZIP |
| GET | `/api/reports/class/:classId/cumulative` | Read cumulative class report |
| GET | `/api/school-report/pdf` | Download school report PDF |

## 11. Report and grading configuration

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/report-settings/` | Read report settings |
| PUT | `/api/report-settings/header` | Update report header |
| PUT | `/api/report-settings/period` | Update term/report period |
| PUT | `/api/report-settings/signature/:level` | Update level signature |
| PUT | `/api/report-settings/layout/:level` | Update report layout |
| GET | `/api/report-settings/development/:level` | Read development settings |
| PUT | `/api/report-settings/development/:level` | Update development settings |

Report-card layout settings are available to school administrators independently of the optional Document Designer entitlement. The layout JSON accepts `template` (`classic`, `modern`, `minimal`, `compact`, `ledger`, or `nursery`), `density` (`standard`, `compact`, or `fit-one-page`), `columnLayout` (`auto`, `single`, or `two-column`), and boolean section-visibility fields. The separate `/api/document-templates` endpoints remain protected by the `document_designer` entitlement.
| GET | `/api/grading-config/` | Read grading configuration |
| PUT | `/api/grading-config/` | Update grading configuration |

## 12. Announcements, email, and SMS

Both `announcements.js` and `messaging.js` are mounted under `/api/announcements`. SMS account/history tools are mounted under `/api/sms`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/announcements/` | List announcements |
| GET | `/api/announcements/unread-count` | Read unread count |
| POST | `/api/announcements/read` | Mark announcement(s) read |
| POST | `/api/announcements/` | Create announcement |
| GET | `/api/announcements/:id/recipients` | Read resolved recipients |
| POST | `/api/announcements/email-test` | Test email configuration |
| POST | `/api/announcements/:id/email` | Send announcement email |
| POST | `/api/announcements/:id/attachments` | Add attachment |
| GET | `/api/announcements/:id/attachments/:fileId` | Download attachment |
| DELETE | `/api/announcements/:id` | Delete announcement |
| GET | `/api/announcements/channels` | Read channel configuration |
| GET | `/api/announcements/preview` | Preview recipients/counts |
| POST | `/api/announcements/:id/send` | Start requested announcement delivery |
| POST | `/api/announcements/:id/sms` | Send announcement SMS |
| GET | `/api/announcements/:id/sms-fallback` | Read SMS fallback |
| POST | `/api/announcements/:id/sms-fallback` | Send SMS fallback |
| GET | `/api/announcements/:id/sms-status` | Read announcement SMS status |
| GET | `/api/sms/account` | Read SMS provider account details |
| GET | `/api/sms/stats` | Read SMS usage statistics |
| GET | `/api/sms/history` | Read SMS history |
| GET | `/api/sms/messages/:id` | Read SMS message |
| POST | `/api/sms/messages/:id/retry` | Retry SMS message |
| GET | `/api/sms/messages/:id/status` | Read SMS delivery status |
| POST | `/api/sms/estimate` | Estimate SMS cost |
| POST | `/api/sms/send` | Send SMS |
| POST | `/api/sms/test` | Test SMS provider |

## 13. Activity and administrative utility

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/activity/` | Read activity history |
| POST | `/api/admin/reset-demo` | Demo reset; must remain disabled in real environments |

## 14. Authorization notes

The endpoint inventory above does not replace per-handler authorization review.

- All routes under the authenticated `/api` tree require a school membership at the global middleware layer.
- Several route groups apply additional `adminOnly` checks.
- Teacher-specific access is enforced in route handlers and shared access utilities.
- Platform administrators are rejected from the school route tree and require dedicated platform endpoints.
- The current platform admin route set is incomplete.

Before publishing this as a stable external API contract, add exact request/response schemas, status codes, pagination behavior, error formats, role requirements, and examples for each endpoint.

## 15. Multi-tenant implementation warning

This is an inventory of routes present in the current source, not a certification that every endpoint is tenant-safe. Background workers, public branding, reports, messaging, and legacy academic routes still require explicit tenant and cross-tenant relationship audits. Do not deploy the intermediate multi-tenant branch as a production multi-tenant release.

## 16. Request and error conventions

### Authentication header

Authenticated school routes use:

```http
Authorization: Bearer <school-membership-jwt>
Content-Type: application/json
```

The school JWT is bound to a verified membership. Do not send a school ID as a substitute for a valid token.

### Validation and common error responses

The central error middleware in `src/middleware/errors.js` currently returns:

| HTTP status | Condition | Response shape |
|---|---|---|
| 400 | Zod validation failure | `{ "error": "Validation failed.", "details": [{ "field": "...", "message": "..." }] }` |
| 400 | Invalid JSON body | `{ "error": "Request body is not valid JSON." }` |
| 400 | Invalid database value/date/UUID/check | `{ "error": "Invalid data supplied." }` |
| 401 | Missing/invalid/expired token or inactive identity/membership | Error message object |
| 403 | Authenticated identity lacks required school/role authority | Error message object |
| 404 | Unknown route or tenant-scoped record not found | Error message object |
| 409 | Duplicate key or foreign-key conflict | Error message object, sometimes with details |
| 429 | Login rate limit exceeded | Rate-limit response |
| 500 | Unexpected server error | `{ "error": "Something went wrong on the server." }` |

Unexpected errors are logged by the API error handler. Do not expose stack traces or secrets to clients.

### Pagination

The shared pagination helper `getPagination(req, maxLimit)` reads `page` and `limit`, defaults to page 1 and limit 20, clamps page to at least 1, and clamps limit to the route's maximum. Each endpoint's actual pagination contract must be checked in its handler.

### Duplicate and relationship conflicts

The current error handler maps PostgreSQL unique violation (`23505`) to HTTP 409 and foreign-key violation (`23503`) to HTTP 409. Some legacy constraint names have friendly messages. Tenant-aware composite constraints may require new message mappings.

### Contract limitations

This section describes shared middleware behavior only. Individual routes may return additional response fields, status codes, or domain-specific errors. A complete OpenAPI specification still needs exact per-endpoint schemas, examples, security requirements, and response models.


## 17. Document Designer

All endpoints below are mounted under /api/document-templates and require an authenticated school administrator with an active document_designer subscription.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/document-templates` | List the school's non-archived templates and latest published versions |
| POST | `/api/document-templates` | Create a template and its first validated draft version |
| GET | `/api/document-templates/:templateId` | Read a tenant-owned template and its versions |
| PUT | `/api/document-templates/:templateId/versions/:versionId` | Update a draft version; published versions are immutable |
| POST | `/api/document-templates/:templateId/versions` | Create the next draft from the latest published version |
| POST | `/api/document-templates/:templateId/versions/:versionId/validate` | Validate a saved version |
| POST | `/api/document-templates/:templateId/versions/:versionId/preview` | Render representative sample data for layout review |
| POST | `/api/document-templates/:templateId/versions/:versionId/preview/report-card` | Preview a report-card template using the official tenant-scoped report data |
| POST | `/api/document-templates/:templateId/versions/:versionId/preview/report-card.pdf` | Return an in-memory PDFKit report-card preview; not stored in generated-document history |
| POST | `/api/document-templates/:templateId/versions/:versionId/publish` | Publish an immutable draft version |
| POST | `/api/document-templates/:templateId/archive` | Archive a template |

The report-card preview request body requires `classId`, `studentId`, `year`, and `term`. It reuses the report-card calculation and approval rules; it does not accept arbitrary student data. The sample preview uses fictitious demonstration data and returns `sample: true`; report-card preview returns `sample: false`. Both return rendered HTML inside a JSON response.

Image components remain unavailable until tenant-scoped asset storage is implemented. These preview endpoints do not create official PDFs or generated-document history. The staged template migration has not been executed; database/RLS behaviour remains unverified.
