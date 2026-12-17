# Nextech SMS — Open Product Decisions

**Status:** Decision register for product-owner review.  
**Purpose:** Prevent unresolved product choices from being silently converted into implementation assumptions.

| ID | Decision | Current documented assumption | Why a decision is required | Status |
|---|---|---|---|---|
| DEC-001 | School URL versus school-code login | School Code + Email + Password remains the current contract; domains/subdomains may support branding/routing | Confirm whether domain resolution may prefill or replace school code in a future version | Pending |
| DEC-002 | Academic Coordinator permissions | Proposed school-scoped academic oversight role | Approve whether it can manage students, classes, grading, results, attendance reviews, and report templates | Pending |
| DEC-003 | Teacher profile and global identity changes | School-specific employment details; global email/password are account-level | Define secure email-change, invitation, password setup, and recovery workflows | Pending |
| DEC-004 | Teacher onboarding credential | Replace predictable shared default password with invitation or random one-time credential | Choose invitation delivery and forced password setup behavior | Required before production |
| DEC-005 | Optional feature billing period | Per-term pricing is the current product direction | Define term boundaries, prorating, activation mid-term, expiry, grace period, and renewal rules | Pending |
| DEC-006 | Feature pricing currency | Currency must be stored with every price snapshot | Confirm whether Nigeria launch is NGN-only or supports multiple currencies from launch | Pending |
| DEC-007 | Payment verification | School submits payment reference/evidence; SaaS Admin approves/rejects | Confirm manual review versus provider webhook/transaction verification, and accepted evidence | Pending |
| DEC-008 | Feature expiry behavior | Feature access expires; school data is retained | Define read-only/grace behavior for existing records after expiry | Pending |
| DEC-009 | Parent/Guardian portal | Planned future role | Define account invitation, guardian-to-student relationship verification, and visibility boundaries | Future scope |
| DEC-010 | Student portal | Planned future role | Define age/consent policy, identity proofing, and permitted academic records | Future scope |
| DEC-011 | Platform support access | Explicit, audited, time-limited, read-only by default | Approve support roles, reason codes, approval requirement, and emergency access | Pending |
| DEC-012 | AI report comments | AI drafts only; teacher reviews/edits/approves | Define provider, data minimization, retention, languages, and whether school opt-in is required | Pending |
| DEC-013 | Document designer ownership | Templates and assets are school-scoped; platform may provide defaults | Define whether schools may fork platform templates and whether custom templates are paid | Pending |
| DEC-014 | Multi-country configuration | Nigeria-first with extensibility | Define country, timezone, locale, grading, academic calendar, currency, and date-format settings | Later phase |
| DEC-015 | Data retention and deletion | School data must not be deleted on feature expiry | Define retention after school closure, legal hold, export, and deletion-request workflow | Pending |

## Decision handling

- Decisions should be recorded with date, owner, and exact accepted wording.
- A decision that changes an API, database model, billing rule, or permission boundary must update the master documentation and traceability matrix.
- Do not implement pending decisions using an undocumented assumption.
- Security-critical defaults (such as password onboarding and tenant access) must be resolved before production rollout.
