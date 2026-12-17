# Deployment notes

## Public feature pricing API

- Release: public read-only `GET /api/public/features` endpoint.
- Scope: returns active SaaS feature catalogue entries and per-term pricing only.
- Validation: backend CI passed, including automated tests, PostgreSQL tenant migration integration, and Cloudflare Worker bundle validation.
- Deployment target: production Worker `nextech-sms-api`.
