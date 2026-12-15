> **Historical document — superseded for the current MVP (15 December 2026).** This proposal describes optional per-feature billing and is retained for historical context only. Backend PR #28 merged the three-tier per-student subscription foundation into `main`; the active model and remaining implementation gates are documented in `NEXTECH_SMS_MULTI_TENANT_IMPLEMENTATION.md` and `NEXTECH_SMS_DOCUMENTATION_RECONCILIATION.md`. Do not implement this proposal as the current billing workflow or remove legacy records/tables as part of the transition.

---

# Nextech SMS — Optional Feature Billing and Activation Design

> **Superseded for the Nextech MVP (14 December 2026):** This document describes the historical optional per-feature billing model. The MVP now uses three fixed per-student subscription tiers. Legacy feature-order tables and records are retained for history, but the old school/platform feature ordering and payment-review APIs return HTTP 410. Use the current billing transition section in NEXTECH_SMS_MULTI_TENANT_IMPLEMENTATION.md for the active model. This file remains as historical design context only.

**Status:** Proposed technical design; not yet implemented.  
**Billing direction:** Configurable feature prices, charged per school billing term.

## 1. Purpose

Nextech SMS is a modular SaaS platform. Each optional capability can be priced and enabled independently for a school. A school may request one or multiple features. The system calculates the cumulative price for the selected billing period. The school submits payment details/evidence, and the SaaS administrator approves or rejects the request. A feature becomes available only after approval.

## 2. Core rules

1. Feature catalogue and pricing are controlled by SaaS administrators.
2. A school can only request features available for its tenant.
3. The backend recalculates totals; never trust totals supplied by the browser.
4. Each request stores an immutable price snapshot, currency, billing period, and selected feature versions.
5. Payment submission does not activate a feature.
6. Only an authorized SaaS administrator can approve/reject a request.
7. Approval and activation must be atomic and idempotent.
8. Rejected, pending, or cancelled requests must not grant feature access.
9. Expiry removes entitlement, not data.
10. Every state transition must be auditable.

## 3. Proposed data model

### `feature_catalog`

Platform-wide catalogue:
- `id` UUID primary key.
- `feature_key` unique stable key.
- `name`, `description`.
- `status` (draft, active, retired).
- `billing_period` (initially term; extensible).
- `price_amount` numeric with explicit precision.
- `currency` ISO currency code.
- `effective_from`, optional `effective_to`.
- `created_by`, `updated_by`, timestamps.

Catalogue updates must not rewrite existing request/activation snapshots.

### `school_feature_requests`

One request header:
- `id` UUID primary key.
- `school_id` FK.
- `academic_year`, `term` or explicit billing-period identifiers.
- `currency`.
- `subtotal`, `discount_total`, `total_amount`.
- `status` (draft, pending_payment, pending_review, approved, rejected, cancelled).
- `submitted_by`, `submitted_at`.
- `reviewed_by`, `reviewed_at`, `review_note`.
- `idempotency_key` or equivalent duplicate-submission guard.
- Timestamps.

### `school_feature_request_items`

One item per selected feature:
- `id` UUID primary key.
- `school_id` FK.
- `request_id` FK.
- `feature_id` FK to catalogue.
- `feature_key_snapshot`, `feature_name_snapshot`.
- `unit_price_snapshot`, `currency_snapshot`.
- `billing_period_snapshot`.
- `quantity` (default 1, if quantity is meaningful).
- `line_total`.
- Unique constraint preventing duplicate feature lines within one request unless quantity is explicitly supported.

### `school_feature_payments`

Payment submission/reconciliation:
- `id` UUID primary key.
- `school_id` FK.
- `request_id` FK.
- `payment_method`.
- `payment_reference`.
- `amount`, `currency`.
- `evidence_asset_id` or tenant-scoped evidence reference.
- `status` (submitted, verified, rejected, refunded, reversed).
- `submitted_by`, `submitted_at`.
- `verified_by`, `verified_at`, `verification_note`.
- Provider transaction ID and webhook metadata if automated verification is later adopted.

Payment references should be unique within the appropriate provider/account scope. Do not store card numbers or sensitive payment credentials.

### `school_feature_activations`

Entitlement record:
- `id` UUID primary key.
- `school_id` FK.
- `feature_id` FK.
- `request_item_id` FK.
- `starts_at`, `expires_at`.
- `status` (scheduled, active, expired, suspended, cancelled).
- `approved_by`, `approved_at`.
- `renewed_from_activation_id` nullable self-reference.
- `created_at`, `updated_at`.

Enforce only one active entitlement for a school/feature/billing interval unless overlapping activations are explicitly supported.

### `school_feature_events`

Append-only history:
- `id` UUID primary key.
- `school_id` FK.
- `activation_id` or request/payment reference.
- `event_type`.
- `previous_state`, `new_state`.
- `actor_user_id`, `actor_scope`.
- `reason`, `metadata` JSONB.
- `created_at`.

Events should not be updated or deleted through ordinary application flows.

## 4. State transitions

### Request

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> pending_payment
    pending_payment --> pending_review
    pending_review --> approved
    pending_review --> rejected
    draft --> cancelled
    pending_payment --> cancelled
    rejected --> draft
    approved --> [*]
    cancelled --> [*]
```

A rejected request may be resubmitted as a new request or explicitly reopened under a documented policy. Do not mutate an approved request's financial snapshot.

### Activation

```mermaid
stateDiagram-v2
    [*] --> scheduled
    scheduled --> active
    active --> expired
    active --> suspended
    suspended --> active
    active --> cancelled
    expired --> [*]
    cancelled --> [*]
```

Approval creates or schedules an entitlement with a defined start/end. A scheduled activation must not grant access before `starts_at`.

## 5. Price calculation

For each requested feature:
`line_total = unit_price_snapshot × quantity`

Request total:
`total_amount = sum(line_total) - approved_discount_total`

Rules:
- Use decimal/numeric arithmetic, not JavaScript floating-point arithmetic for money.
- Store currency on request and each price snapshot.
- Do not combine currencies into one total.
- Validate the billing term and feature eligibility on the server.
- Record discounts/waivers separately with reason and approving actor.
- Show the school the itemized total before payment submission.
- Reconcile payment amount and currency before approval.

## 6. Proposed API surface

Platform/admin:
- `GET /api/platform/features`
- `POST /api/platform/features`
- `PATCH /api/platform/features/:id`
- `GET /api/platform/feature-requests`
- `GET /api/platform/feature-requests/:id`
- `POST /api/platform/feature-requests/:id/approve`
- `POST /api/platform/feature-requests/:id/reject`
- `GET /api/platform/feature-activations`

School:
- `GET /api/features/catalogue`
- `GET /api/features/activations`
- `POST /api/features/requests`
- `GET /api/features/requests/:id`
- `POST /api/features/requests/:id/payment`
- `POST /api/features/requests/:id/cancel`

These are proposed paths, not current endpoints.

## 7. Backend enforcement

- Implement a central `hasFeature(schoolId, featureKey, atTime)` entitlement check.
- Enforce entitlements in backend routes/services, not only in the frontend navigation.
- Platform endpoints must use platform-admin authorization, not generic school-admin middleware.
- School endpoints must use the authenticated tenant ID.
- Payment review must use a transaction with row locking or an equivalent concurrency guard.
- Approval must create the activation and event in the same transaction.
- Use idempotency keys for payment webhook and approval processing.
- Queue renewal/expiry notifications with explicit school ID.
- Keep all generated evidence assets tenant-scoped.

## 8. Frontend workflow

School dashboard:
1. Browse feature catalogue.
2. Select features.
3. View itemized term prices and cumulative total.
4. Confirm request.
5. Submit payment reference/evidence.
6. Track pending/approved/rejected status.
7. View active features and expiry dates.

SaaS dashboard:
1. Configure catalogue and prices.
2. Review pending requests.
3. Verify payment details/evidence.
4. Approve or reject with a reason.
5. Inspect activation/expiry history.
6. Review school feature usage and renewal status.

## 9. Required tests

- School A cannot view or submit a request for School B.
- School cannot edit catalogue prices.
- Client-supplied total is ignored/rejected; server recomputes it.
- Multiple features produce correct itemized and aggregate totals.
- Mixed currencies cannot be combined.
- Price changes do not alter existing requests.
- Pending/rejected requests do not activate features.
- Duplicate approval cannot create duplicate entitlements.
- Concurrent approvals cannot double-activate.
- Payment amount/currency mismatch blocks approval.
- Expiry disables entitlement but retains all school data.
- Renewal creates a linked activation history.
- Platform admin actions are authorized and audited.
