> **Documentation status — 15 December 2026:** The active MVP billing model is three-tier per-student subscriptions. `NEXTECH_SMS_FEATURE_BILLING_DESIGN.md` is a superseded historical design; `NEXTECH_SMS_DATABASE_DICTIONARY.md` is a historical schema inventory and does not certify production migration state. Backend PR #27 and #28 are merged; frontend subscription UI PR #28 remains open/unmerged. Start with the [cross-repository documentation reconciliation](NEXTECH_SMS_DOCUMENTATION_RECONCILIATION.md) for current merge state, authoritative billing rules, and release gates.

---

# Nextech SMS — Documentation Index

This directory contains the product, engineering, API, data, and operational references for Nextech SMS.

## Core project references

- [Implementation Roadmap](NEXTECH_SMS_IMPLEMENTATION_ROADMAP.md) — phased engineering sequence, dependencies, and exit criteria.

- [Document Designer Technical Design](NEXTECH_SMS_DOCUMENT_DESIGNER_DESIGN.md) — target template editor, validated versioning, safe bindings, and PDF renderer.
- [AI Report Comment Design](NEXTECH_SMS_AI_REPORT_COMMENT_DESIGN.md) — draft-only AI workflow with teacher review and approval.
- [Feature Billing Design](NEXTECH_SMS_FEATURE_BILLING_DESIGN.md) — proposed catalogue, price snapshots, payment review, activation, and expiry model.
- [Open Product Decisions](NEXTECH_SMS_OPEN_PRODUCT_DECISIONS.md) — unresolved product, billing, permission, identity, and future-scope decisions requiring owner review.

- [Master Project Documentation](NEXTECH_SMS_MASTER_PROJECT_DOCUMENTATION.md) — product vision, ownership, architecture, modules, SaaS billing, document designer, AI boundaries, security, rollout gates, and definition of done.
- [Multi-Tenant Implementation Status](NEXTECH_SMS_MULTI_TENANT_IMPLEMENTATION.md) — implementation progress, commits/features, technical blockers, and validation status.

## Engineering references

- [Requirements Traceability Matrix](NEXTECH_SMS_REQUIREMENTS_TRACEABILITY.md) — maps product requirements to documents, implementation evidence, and blockers.

- [API Reference](NEXTECH_SMS_API_REFERENCE.md) — current Express route inventory. Request/response schemas and final authorization matrix are still pending.
- [Database Dictionary](NEXTECH_SMS_DATABASE_DICTIONARY.md) — legacy SQL schema table and column inventory. Final constraints and ER model require validation against the migrated schema.
- [Logical ER Diagram](NEXTECH_SMS_ERD.md) — logical relationship diagrams; final database constraints still require validation.
- [Tenant Isolation Audit](NEXTECH_SMS_TENANT_ISOLATION_AUDIT.md) — partial static audit of routes, services, public endpoints, and background jobs.
- [Role and Permission Matrix](NEXTECH_SMS_ROLE_PERMISSION_MATRIX.md) — proposed platform/school role boundaries; draft awaiting product-owner approval.

## Operations and user guides

- [Environment Configuration](NEXTECH_SMS_ENVIRONMENT_CONFIGURATION.md) — current backend environment variables, defaults, and security cautions.
- [Operations Runbook](NEXTECH_SMS_OPERATIONS_RUNBOOK.md) — environment safety, migration validation, backup/restore, release gates, monitoring, and incident response.
- [School Administrator Guide](NEXTECH_SMS_SCHOOL_ADMIN_GUIDE.md) — school onboarding, staff, academic setup, reports, attendance, messaging, and optional features.
- [SaaS Administrator Guide](NEXTECH_SMS_SAAS_ADMIN_GUIDE.md) — school lifecycle, school codes, feature catalogue, payment approval, expiry, and platform support access.

## Documentation status

The documentation set is a working reference. It must not be treated as proof that planned features exist or that the multi-tenant migration is production-ready. Refer to the implementation status and rollout gates before any release or database operation.
