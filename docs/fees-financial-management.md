# Fees and Financial Management — Testing Release

This module is deployed only to the isolated testing environment. It does not replace or write to the legacy `report_fees` table.

## Implemented

- Fee categories with per-category instalment eligibility.
- One fee structure per education section (Nursery, Primary, JSS, SSS), academic year and term.
- Draft and published fee structures.
- Bulk invoice generation for active students in a section, optionally limited to one class.
- Invoice item and fee snapshots; later changes to a fee structure do not rewrite issued invoice lines.
- Payment recording with or without an invoice; methods: Cash, Bank transfer, POS, Cheque, Other.
- Automatic payment allocation to the selected invoice, with excess or invoice-free payments held as student credit.
- Student statements, invoice detail, payment history, receipt number generation.
- Payment reversals with reason and audit record; financial transactions are not deleted.
- Discount, waiver and additional-charge adjustment request/approval API. Adjustments are only allowed before payments are allocated to the invoice; administrator approval is required.
- Financial audit records.
- Finance staff accounts for bursars and cashiers; normal login is used.
- Role separation: Admin and bursar manage fee structures; Admin, bursar and cashier record payments; only Admin creates finance staff and approves adjustments.

## Arrears policy

The bursar can select one policy under Finance → Settings:

- `manual_review`: unpaid previous invoices remain visible on the student's statement; invoice generation is not automatically blocked.
- `carry_forward`: previous balances remain open and visible on the student statement; they are not silently added to the next term's invoice.
- `block_new_invoice`: invoice generation is stopped for the selected section/class if a student has an unpaid invoice from an earlier term/session.

## Installment rule

A partial payment is accepted only when all charge lines on that invoice allow instalments. If any line disallows instalments, the full outstanding invoice balance is required. This is a conservative invoice-level rule for this first testing release.

## API routes

All routes are under `/api/finance` and require a finance role:

- `GET /overview`
- `GET, POST /categories`; `PATCH /categories/:id`
- `GET, POST /structures`; `POST /structures/:id/publish`
- `POST /invoices/generate`; `GET /invoices`; `GET /invoices/:id`
- `POST /payments`; `GET /payments`; `POST /payments/:id/allocate`; `POST /payments/:id/reverse`
- `GET /students/:id/statement`
- `GET, PUT /settings`
- Admin only: `GET, POST /staff`; `GET /audit`
- Manager: `GET /adjustments`; `POST /invoices/:id/adjustments`
- Admin only: `PATCH /adjustments/:id/decision`

## Testing checklist

1. Create fee categories and set instalment eligibility.
2. Create a fee structure for each section and term; verify each section can have only one structure per period.
3. Publish the structure and generate invoices for a test section.
4. Verify repeat generation skips existing invoices.
5. Record a full payment, a permitted instalment, and a payment without an invoice.
6. Verify balances, student credit and statement totals.
7. Reverse a test payment and verify the invoice balance is restored and the reversal is audited.
8. Test arrears policies with test invoices.
9. Create a bursar and cashier account; verify their role restrictions.
10. Test adjustment requests and administrator approval through the API.

## Current testing-release limitations

- The Finance UI currently covers categories, structures, invoice generation and lookup, payment recording/history, student statements, arrears settings, and finance staff creation.
- Credit allocation, adjustment approval/review, and audit-log review are exposed through backend API routes but do not yet have dedicated UI controls.
- Receipts are rendered by the browser as a basic printable receipt; a branded PDF receipt is a later enhancement.
- Automatic overdue-state processing, refunds to external payment methods, bank statement reconciliation, and downloadable finance reports are not included in this first release.

## Safety

Only the dedicated testing Render service and the Neon project `Ibno Abbas Testing` are used. Do not point this service at a production database. Do not merge the testing branches into `main` until the user approves the tested feature set.
