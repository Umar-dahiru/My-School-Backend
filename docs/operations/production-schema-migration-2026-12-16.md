# Production database migration record

Applied to the Neon production `main` branch on 2026-12-16 after explicit owner approval.

Migrations applied in order:

1. `20261219_nextech_three_tier_billing.sql`
2. `20261215_nextech_enrollment_history.sql`
3. `20261215_nextech_school_sections.sql`

Post-application verification confirmed that the billing, enrollment-history, and school-section tables exist; the active school has a 14-day Tier 2 trial; and all eight new tables have row-level security enabled and forced. The production Worker role `nextech_worker` does not have `BYPASSRLS`.

The migration preserved existing student records and admission numbers. No tenant identifiers or personal records are recorded here.
