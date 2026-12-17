# Nextech SMS — Environment Configuration Reference

**Source:** `src/config.js` on `main`.  
**Status:** Current backend configuration inventory; verify source before changing names or defaults.

Never store actual secret values in this document, Git, screenshots, or issue descriptions.

## 1. Required variables

| Variable | Required | Purpose |
|---|---:|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | JWT signing secret |

Current code requires `JWT_SECRET` to be at least 16 characters. For production, use a cryptographically random secret of at least 32 bytes (or stronger organizational policy), rotate it through an approved process, and never reuse it across environments.

## 2. Application and database

| Variable | Default/current behavior | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP listen port |
| `NODE_ENV` | Non-production unless set to `production` | Production logging behavior |
| `DATABASE_SSL` | Auto-detected for hosted database URLs unless explicitly set | PostgreSQL SSL |
| `PGSSL` | Used if `DATABASE_SSL` is absent | Alternate SSL flag |
| `JWT_EXPIRES` | `8h` | JWT expiry |
| `CORS_ORIGIN` | `http://localhost:8080` | Comma-separated allowed origins |
| `PUBLIC_API_URL` | Empty | Public API base URL used for email logo URLs |

Use a separate database URL and JWT secret for each environment. The application currently detects hosted database URLs and enables SSL by default; confirm this behavior with the chosen provider and certificate policy.

## 3. Teacher account defaults

| Variable | Default/current behavior | Purpose |
|---|---|---|
| `DEFAULT_TEACHER_PASSWORD` | `teacher123` | Fallback password when teacher creation omits a password |

**Security blocker:** the default teacher password is predictable. Production onboarding should use one-time invitations or secure random credentials with forced password setup. Do not use the default value in production. Disable this fallback or require an explicit secure value before production release.

## 4. Demo reset

| Variable | Default/current behavior | Purpose |
|---|---|---|
| `ALLOW_DEMO_RESET` | Disabled unless exactly `true` | Enables the demo reset route |

Keep `ALLOW_DEMO_RESET` unset or false in every real school environment. The underlying seed/reset script is destructive and must not be used as a tenant provisioning mechanism.

## 5. Email delivery

| Variable | Default/current behavior | Purpose |
|---|---|---|
| `EMAIL_PROVIDER` | `gmail` | Provider selection (`gmail` or `brevo` in current config comments) |
| `EMAIL_FROM` | Falls back to `GMAIL_USER` | Sender address |
| `GMAIL_USER` | Empty | Gmail account |
| `GMAIL_APP_PASSWORD` | Empty; whitespace removed | Gmail app password |
| `BREVO_API_KEY` | Empty | Brevo API key |
| `BREVO_API_URL` | Brevo v3 SMTP endpoint | Provider endpoint |
| `EMAIL_BLOCK_SIZE` | Provider-specific default, capped by provider | Recipients per send block |
| `EMAIL_DAILY_LIMIT` | Provider-specific default; zero means no local limit | Local daily email quota |

Store email credentials in the hosting provider's secret manager. A local quota is not a substitute for provider-side rate limits or account limits.

## 6. SMS delivery

| Variable | Default/current behavior | Purpose |
|---|---|---|
| `TEXTFLOW_API_TOKEN` | Empty | TextFlow API credential |
| `TEXTFLOW_SENDER_ID` | `Textflow` | Sender ID |
| `TEXTFLOW_BASE_URL` | `https://textflow.ng/api/v1` | Provider API base URL |
| `SMS_BLOCK_SIZE` | `100`, capped at 200 | Messages per send block |
| `SMS_PRICE_PER_PAGE` | `7` | Local cost estimate per SMS page |

Confirm provider pricing and sender-ID approval independently. Do not assume local price estimates are provider invoices.

## 7. Environment separation checklist

For each environment:
- [ ] Confirm environment name and owner.
- [ ] Confirm the exact database target before setting `DATABASE_URL`.
- [ ] Use unique JWT and provider secrets.
- [ ] Set only the required CORS origins.
- [ ] Keep demo reset disabled outside disposable development.
- [ ] Set a secure teacher invitation/password flow.
- [ ] Confirm email/SMS provider accounts and sender IDs.
- [ ] Confirm backup and restore procedures.
- [ ] Never copy production secrets into staging or local development.

## 8. Known configuration gaps

- Current config accepts a 16-character JWT secret; production policy should require a stronger random secret.
- The default teacher password is predictable and should be replaced with secure invitation/reset.
- Email/SMS configuration is currently environment-wide. Multi-tenant billing, per-school sender identities, and provider-account allocation need explicit product decisions.
- Public logo URLs currently assume one global public logo endpoint; this must become school-aware before multi-tenant messaging is enabled.
