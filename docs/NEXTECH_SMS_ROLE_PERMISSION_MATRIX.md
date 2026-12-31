# Nextech SMS — Role and Permission Matrix

**Status:** Draft for product-owner approval  
**Purpose:** Define platform-level and school-level authority boundaries before implementing the SaaS administration and permission APIs.

> This is a proposed product permission model, not proof that all permissions are currently enforced in code. Current middleware and route behavior must be audited against this matrix before production release.

## 1. Role scopes

| Role | Scope | Identity model |
|---|---|---|
| SaaS Admin / Platform Admin | Entire Nextech platform | Global user plus active `platform_admins` record |
| School Admin | One school | Global user plus `school_memberships` record with `school_admin` role |
| Academic Coordinator | One school | Global user plus school membership; exact permission set requires approval |
| Teacher | One school | Global user plus `teacher` membership and school teacher profile |
| Parent/Guardian | One school / linked dependants | Planned membership and guardian-student relationship |
| Student | One school / own student record | Planned membership and student-account relationship |

A user may have memberships in multiple schools. The selected school membership determines the role and tenant scope for that school session.

## 2. Proposed permission matrix

Legend: **Allow** = intended authority; **Limited** = only within assigned/linked records or with workflow restrictions; **Request** = may request but cannot approve; **No** = not permitted; **Future** = planned, not currently delivered.

| Capability | SaaS Admin | School Admin | Academic Coordinator | Teacher | Parent/Guardian | Student |
|---|---|---|---|---|---|---|
| Create/disable school tenant | Allow | No | No | No | No | No |
| Generate/regenerate school code | Allow (audited) | View own code | No | No | No | No |
| Manage platform admins | Allow | No | No | No | No | No |
| Manage school administrators | Platform support only | Allow | No | No | No | No |
| Manage school teacher memberships | Platform support only | Allow | Limited (if delegated) | No | No | No |
| Manage school profile/branding | Platform support only | Allow | No | No | No | No |
| Manage classes and subjects | Platform support only | Allow | Allow (proposed) | No | No | No |
| Assign teachers to classes/subjects | Platform support only | Allow | Allow (proposed) | No | No | No |
| Register/manage students | Platform support only | Allow | Allow (proposed) | Limited (proposed) | No | No |
| View student academic profile | Explicit support access only | Allow | Allow (proposed) | Limited to assigned students | Linked child only (future) | Own record (future) |
| Enter assessment scores | No routine editing | Oversight | Oversight/review (proposed) | Limited to assigned classes/subjects | No | No |
| Submit/review results | No routine school approval | Allow | Allow (proposed) | Submit own work | No | No |
| Correct approved results | Audited support only | Allow with audit | Limited with approval (proposed) | Request/limited workflow | No | No |
| Take daily attendance | No routine entry | Allow | Allow (proposed) | Limited to assigned/class-teacher classes | No | No |
| Approve attendance edit requests | No routine school approval | Allow | Allow (proposed) | No | No | No |
| Promote/graduate students | No routine action | Allow | Allow (proposed) | No | No | No |
| Configure grading/report settings | Platform catalogue/defaults only | Allow | Limited (proposed) | No | No | No |
| Generate/print reports | Explicit support access only | Allow | Allow (proposed) | Limited to assigned classes | Linked child reports (future) | Own reports (future) |
| Create/send announcements | Platform notices only | Allow | Limited (proposed) | No unless delegated | No | No |
| Parent-school chat | No routine access; reported-message review only when audited | School-office conversations; reported-message review | No | Conversations for assigned class as class teacher | Only approved linked children; class teacher or school office | No |
| View SMS provider/account billing | Platform billing only | School-level usage (if enabled) | No | No | No | No |
| Select optional paid features | No (catalogue owner) | Request | No | No | No | No |
| Approve feature payment/activation | Allow | No | No | No | No | No |
| Configure feature prices | Allow | No | No | No | No | No |
| Create/edit document templates | Platform defaults | Allow within school | Allow (proposed) | Limited (proposed) | No | No |
| Approve AI report comments | No routine approval | Oversight | Oversight (proposed) | Allow for own assigned students | No | No |
| Access another school's data | No implicit access; explicit audited support only | No | No | No | No | No |

### Parent-school chat route scope (approved)

- Parent access is limited to an approved `parent_student_links` row for the requested school and child.
- A parent may open one private conversation per linked child with the current class teacher, and one with the school office.
- A teacher may read and reply only to conversations addressed to that teacher for the teacher's assigned class.
- School admins may read and reply to school-office conversations. They do not receive blanket access to private teacher conversations.
- Platform admins and students have no routine chat access. Any later reported-message review must be separately authorized and audited.
- Every request is school-scoped and gated by the Tier 2 `parent_school_chat` feature entitlement.
- Stage 1 routes: `GET/POST /api/parent-school-chat/schools/:schoolId/conversations` and `GET/POST /api/parent-school-chat/schools/:schoolId/conversations/:conversationId/messages`. Parent tokens are authenticated before the generic school-membership gate; the chat router checks the approved link and then establishes the requested school tenant context.

## 3. Non-negotiable authorization rules

1. School roles are stored on `school_memberships`; do not use `users.role` as the authority source.
2. Platform authority is stored separately in `platform_admins`.
3. A platform administrator must not pass generic school-admin middleware.
4. School admins can administer only the school ID in their verified session.
5. Teachers can act only within their active school membership and assigned classes/subjects, except explicitly approved school-wide duties.
6. A user who belongs to two schools must receive distinct authorization contexts for each school.
7. Removing a membership must not delete the global user or other school memberships.
8. Sensitive actions must be audited, including membership changes, result corrections, approval decisions, school-code changes, and feature activation decisions.
9. Parent/student access is future scope and must be based on verified guardian/student relationships, not a broad school role.
10. Cross-tenant support access must be time-bounded, reason-coded, and auditable if introduced.

## 4. Current implementation observations

- School authentication issues a membership-bound token.
- Authentication middleware revalidates user, membership, and school status.
- Platform admin authentication uses a separate token kind and `platform_admins` lookup.
- Generic school API middleware rejects platform-only identities.
- School admin management uses school memberships.
- Teacher management uses school memberships and school-specific profiles.
- Some route handlers have additional `adminOnly` or assignment checks.
- Dedicated SaaS admin endpoints and a full permission matrix enforcement test suite remain incomplete.
- Until product-owner approval defines the Academic Coordinator permission set, the current implementation fails closed for this role on broad class, student, dashboard, activity, assessment, result, and exam routes. This is a temporary safe default, not the final proposed permission model.

## 5. Approval required

Before treating this matrix as final, the product owner must approve:
- Whether Academic Coordinator can manage student records or only academic workflows.
- Whether Academic Coordinator can approve result sheets and attendance corrections.
- Whether teachers may edit student profiles or only view them.
- Which roles can create/send announcements.
- Whether school admins may delegate document template editing.
- Parent/Guardian and Student portal permissions.
- The exact scope and audit process for platform support access.


### Parent-school chat realtime route scope (approved Stage 3)

- `POST /api/parent-school-chat/schools/:schoolId/conversations/:conversationId/realtime-token` is available only to the parent linked to the conversation or the assigned class teacher / school-office admin for that conversation.
- Token issuance rechecks active school membership, approved parent link, conversation visibility and the Tier 2 entitlement. Tokens expire after two minutes; the Durable Object rejects invalid or expired signatures and closes expired sockets.
- The Worker routes only `/api/parent-school-chat/realtime` WebSocket upgrades to one Durable Object named by school ID. Conversation IDs are socket tags; messages are broadcast only after Neon persistence.
- The polling fallback is client-side, every 20 seconds while the chat tab is visible and the socket is unavailable. It stops while hidden and deduplicates messages by ID.

### Parent-school chat Stage 4 route scope (approved)

| Route | Parent | Assigned class teacher | School office admin | Platform admin |
|---|---|---|---|---|
| `POST /schools/:schoolId/conversations/:conversationId/read` | Own conversation | Assigned conversation | Office conversation | No |
| `POST /schools/:schoolId/conversations/:conversationId/block` / `unblock` | Own conversation | Assigned conversation | Office conversation | No |
| `POST /schools/:schoolId/conversations/:conversationId/reports` | Visible conversation | Visible conversation | Office conversation | No |
| `GET /schools/:schoolId/preferences` / `PUT /schools/:schoolId/preferences` | Own preferences | Own preferences | Own preferences | No |
| `GET /schools/:schoolId/reports` | No | No | School report queue | No |
| `POST /schools/:schoolId/reports/:reportId/review` | No | No | Audited reported-message review | No |

- A block by either participant prevents further message sends in that conversation. Unblocking changes only the block record; no messages are deleted.
- Reported message content is returned to the school office only by the review route, which appends an activity-log entry. The report queue itself returns report metadata only.
- Quiet-hours preferences are per parent/staff account and school. They do not delete or hide messages; messages remain available in the conversation.
- Unread counts are derived from sender kind and each participant's last-read timestamp.
- The daily Worker cron invokes the restricted `cleanup_parent_school_chat_expired()` function. The application roles do not receive direct `DELETE` privilege on chat tables.

## Parent Portal and Admin Parents — mounted route inventory

The following route entries describe the current implemented backend boundary. They are not a replacement for the Phase E mounted-app identity/guessed-ID tests.

| Method / path | Unauthenticated | Parent | Assigned teacher | Other-class teacher | School admin | Office admin | Other school admin | Platform admin |
|---|---|---|---|---|---|---|---|---|
| POST /api/auth/parent-register | Public rate-limited | Public | Public | Public | Public | Public | Public | Public |
| POST /api/auth/parent-verify-email | Public rate-limited | Public | Public | Public | Public | Public | Public | Public |
| POST /api/auth/parent-login | Public rate-limited | Public | Public | Public | Public | Public | Public | Public |
| POST /api/auth/forgot-parent-password | Public rate-limited | Public | Public | Public | Public | Public | Public | Public |
| POST /api/auth/reset-parent-password | Public rate-limited | Public | Public | Public | Public | Public | Public | Public |
| POST /api/auth/parent-school-link | 401 | Own parent identity only; guardian contact must match | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-school-links | 401 | Own links in eligible Tier 2+ schools | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-students | 401 | Own approved children in requested school | 403 | 403 | 403 | 403 | 403 | 403 |
| GET/POST /api/auth/parent-students/:studentId/photo | 401 | Own approved child; photo entitlement on | 403 | 403 | 403 | 403 | 403 | 403 |
| GET/POST/DELETE /api/auth/parent-profile-photo | 401 | Own parent-school profile; write requires Tier 3 and upload toggle on POST | 403 | 403 | 403 | 403 | 403 | 403 |
| POST /api/auth/parent-resend-verification | Public rate-limited | Public | Public | Public | Public | Public | Public | Public |
| POST /api/auth/parent-change-password | 401 | Own parent identity; current password required | 403 | 403 | 403 | 403 | 403 | 403 |
| POST /api/auth/parent-update-phone | 401 | Own parent identity; current password required | 403 | 403 | 403 | 403 | 403 | 403 |
| POST /api/auth/parent-request-email-change | 401 | Own parent identity; current password + new-email verification | 403 | 403 | 403 | 403 | 403 | 403 |
| POST /api/auth/parent-confirm-email-change | 401 | Own parent identity; one-time code | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-students/:studentId/notices | 401 | Own approved child; class/audience filtered | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-students/:studentId/attendance | 401 | Own approved child; attendance entitlement | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-students/:studentId/results/periods | 401 | Own approved child; only approved/published periods | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-students/:studentId/results | 401 | Own approved child; report approval rules; QR only when configured + entitled | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/auth/parent-school-info | 401 | Own linked school information only | 403 | 403 | 403 | 403 | 403 | 403 |
| GET /api/parent-links/requests | 401 | 403 | 403 | 403 | Own school, Tier 2 | Not currently a distinct role | 403 | 403 |
| PATCH /api/parent-links/:id/decision | 401 | 403 | 403 | 403 | Own school pending request, Tier 2; audited | Not currently a distinct role | 404 for foreign-school ID | 403 |
| GET /api/parent-links/class-parents | 401 | 403 | Assigned-class approved parents; name/contact only | Assigned-class approved parents; name/contact only | Own school all approved parents | Not currently a distinct role | 403 | 403 |
| GET /api/parent-links/parents | 401 | 403 | 403 | 403 | Own school; search/filter/pagination; Tier 2 | Not currently a distinct role | 403 | 403 |
| GET /api/parent-links/parents/:parentId | 401 | 403 | 403 | 403 | Own-school parent details + activity; Tier 2 | Not currently a distinct role | 404 | 403 |
| POST /api/parent-links/parents/:parentId/links | 401 | 403 | 403 | 403 | Own-school parent and active student; audited | Not currently a distinct role | 404 | 403 |
| PATCH /api/parent-links/parents/:parentId/links/:linkId/unlink | 401 | 403 | 403 | 403 | Own-school link only; audited, non-destructive | Not currently a distinct role | 404 | 403 |
| GET /api/parent-links/parents/:parentId/eligible-students | 401 | 403 | 403 | 403 | Own-school active students not already pending/approved | Not currently a distinct role | 404 | 403 |
| POST /api/auth/admin-parent-password-reset | 401 | 403 | 403 | 403 | Own-school linked parent; active school admin only; audited | Not currently a distinct role | 404 | 403 |
| POST /api/auth/admin-parent-resend-verification | 401 | 403 | 403 | 403 | Own-school linked pending parent; active school admin only; audited | Not currently a distinct role | 404 | 403 |
| /api/parent-school-chat/* | 401 | Approved linked child and own conversation; Tier 2 chat entitlement | Assigned conversation only | 403 | Office conversations / audited report review only | Not currently a distinct role | 403 | 403 |

### Parent route guard and decision rules

- Parent account routes are mounted before generic school membership middleware and must authenticate the parent identity inside each protected route.
- Every parent student/profile read or write must be scoped by the authenticated parent ID and requested school ID; child photo operations must also verify the exact approved parent-child link.
- Parent link request submission is rate-limited. A duplicate pending request may update its relationship; an approved or rejected decision is final and cannot be reset by another POST. Changing a final decision requires an explicit unlink workflow.
- School-side approval/decline is limited to the active school and pending request. The action is written to the existing activity_logs table.
- Office-admin is not a membership role in the current schema (school_memberships currently permits school_admin, teacher and academic_coordinator). Office-admin permissions remain a documented product question; do not grant them by guessing or by treating teachers as administrators.
- Teacher read-only access is exposed through GET /api/parent-links/class-parents before the admin-only router guard. It returns only approved parents connected to the teacher's assigned classes; it must not inherit admin parent-management routes.

- Parent relationship status includes additive `unlinked`. It preserves the row and its audit history. A parent may submit a new request after an administrator explicitly unlinks the relationship; approved/rejected decisions cannot be overwritten by a new request.


## Subscription renewal and expiry — route authorization matrix

The subscription lifecycle is date-derived in one place. In trial, active and due-soon states, normal permissions continue. Grace lasts 14 days after the paid/trial period end and remains fully writable. In read-only, ordinary school GET/HEAD/OPTIONS requests remain available; school writes return HTTP 402 with a stable subscription code. Tier 2 and Tier 3 feature routes are paused in read-only. A manual platform suspension also preserves safe reads.

| Method / path | Unauthenticated | Parent | Teacher | School admin | Platform admin | Read-only behavior / tenant boundary |
|---|---|---|---|---|---|---|
| POST /api/auth/login, /api/auth/forgot-password, /api/auth/reset-password | Public rate-limited / token-gated | N/A | Public / token-gated | Public / token-gated | Platform identity uses separate login | Always available; no billing details in reset responses |
| GET /api/subscription/access | 401 | 403 | Own school entitlement summary only | Own school entitlement summary only | 403 | Safe status/tier-level data only; no prices or invoice details |
| GET /api/billing/subscription, /history, /tiers | 401 | 403 | 403 | Own school only | 403 | Available to school admin so renewal remains possible |
| POST /api/billing/quote | 401 | 403 | 403 | Own school only | 403 | Available; quote snapshots term-start student count and current price |
| GET /api/billing/payment-instructions, /invoices | 401 | 403 | 403 | Own school only | 403 | Available in every lifecycle state |
| POST /api/billing/invoices | 401 | 403 | 403 | Own school quote only | 403 | Available in every lifecycle state; guessed invoice ID from another school returns 404 |
| POST /api/billing/invoices/:invoiceId/paid | 401 | 403 | 403 | Own school invoice only | 403 | Available in every lifecycle state; records waiting confirmation only; cannot activate a subscription |
| GET /api/billing/notifications | 401 | 403 | 403 | Own admin notifications only | 403 | Available; tenant and recipient scoped |
| POST /api/billing/notifications/:notificationId/read | 401 | 403 | 403 | Own notification only | 403 | Available; another school's notification ID returns 404 |
| GET /api/platform/billing | 403 | 403 | 403 | 403 | Platform billing queue | Platform admin only |
| POST /api/platform/billing/payments/:paymentId/confirm | 403 | 403 | 403 | 403 | Confirm waiting payment, issue receipt, activate paid term | Only platform admin; teacher, parent and school admin are denied before transaction |
| POST /api/platform/billing/schools/:schoolId/trial-extension | 403 | 403 | 403 | 403 | One-time, 1–14 day extension | Platform admin only; school is locked and action audited |
| PATCH /api/platform/billing/schools/:schoolId/plan | 403 | 403 | 403 | 403 | Schedule plan for next confirmed renewal | Platform admin only; does not immediately remove data |
| POST /api/platform/billing/schools/:schoolId/suspend, /reactivate | 403 | 403 | 403 | 403 | Suspend or reactivate | Platform admin only; each action requires reason and audit entry; suspension retains safe reads |
| GET /api/reports/class/:classId/data, /student/:id/data | 401 | 403 | Existing school roles | Own school | 403 | Safe report viewing/printing remains available; report approval rules still apply |
| GET /api/auth/parent-students/:studentId/results/periods and /results | 401 | Own approved child only | 403 | 403 | 403 | Published results remain available after expiry; guessed child IDs from another school return 404 |
| GET /api/verify/:token and /verify/:token | Public | Public | Public | Public | Public | Existing QR verification remains public and is never revoked by subscription expiry |
| POST /api/students, PUT/DELETE /api/students/:id, POST /api/students/import | 401 | 403 | 403 | Own school | 403 | HTTP 402 SUBSCRIPTION_READ_ONLY; foreign student IDs remain tenant-scoped |
| POST /api/teachers, PUT/PATCH/DELETE /api/teachers/:id | 401 | 403 | 403 | Own school | 403 | HTTP 402 SUBSCRIPTION_READ_ONLY |
| PUT /api/assessments/bulk, PUT /api/results/draft, POST /api/results/submit, /review, /correct | 401 | 403 | Assigned teacher permissions | Own school | 403 | HTTP 402 SUBSCRIPTION_READ_ONLY |
| PUT /api/attendance/bulk, POST /api/attendance/requests, PATCH /api/attendance/requests/:id, PUT /api/term-attendance/sheet, POST /api/term-attendance/submit, PATCH /api/term-attendance/review | 401 | 403 | Assigned class permissions | Own school | 403 | HTTP 402 SUBSCRIPTION_READ_ONLY |
| POST /api/announcements, DELETE /api/announcements/:id, PUT /api/settings | 401 | 403 | 403 | Own school | 403 | HTTP 402 SUBSCRIPTION_READ_ONLY |
| POST /api/students/:id/photo, DELETE /api/students/:id/photo, POST/DELETE /api/profile-photos/* | 401 | 403 | Existing role rules | Own school | 403 | Tier 3 writes return HTTP 402 SUBSCRIPTION_FEATURE_PAUSED in read-only; stored photo objects are not deleted |
| /api/parent-school-chat/* writes and Tier 2 reads | 401 | Own approved child/conversation | Assigned conversation | Office conversation | 403 | Tier 2 chat is paused in read-only; grace remains fully available; no messages are deleted |

### Read-only and no-data-loss rules

- The shared subscription middleware runs before school workspace routes. It permits safe methods for the base school data in read-only and blocks write methods with HTTP 402 and a stable top-level code.
- Tier 2 and Tier 3 routes have an additional tier-level check; they return SUBSCRIPTION_FEATURE_PAUSED after read-only even for GET requests.
- Parent published-result endpoints are intentionally outside the school workspace middleware and continue to verify the authenticated parent, approved link, school ID and student ID. Notices, attendance, chat and photo features are paused separately.
- Public QR verification is mounted before the subscription middleware. Expiry never changes a verification token or its status.
- School billing is admin-only and bypasses the lifecycle write gate so renewal can proceed. Payment submission creates a pending-review record; it does not activate a plan.
- Platform billing is protected by platformAdminOnly in the application mount and inside the billing router. Every mutation requires a reason or explicit confirmation in the Platform Admin screen and writes platform_audit_logs.
- Tenant-scoped queries must include school_id. Guessed invoice, notification, child, student, conversation or payment identifiers from another school must not reveal data; school-side lookups return 404.
- No expiry, downgrade, suspension, or plan change deletes school records, photos, reports, chat history or QR verification tokens.
