# Phase 6 and Launch-Readiness Report

**Date:** 26 December 2026  
**Working branch:** \`dev\` only. \`main\` was not changed.

## Bottom line

The automated security and regression work has progressed substantially, but Phase 6 is **not fully closed**. Four things remain: secret-value fingerprints need owner-side execution, the Render SPA rewrite needs a dashboard action, the frontend has unresolved high/critical dependency advisories requiring major updates or a replacement, and the final live regression needs the owner's account and Android device.

No secret was rotated. No database, service or branch was deleted. No new paid service or dependency was added.

## Checklist status

| Item | Status | Plain-language result |
|---|---|---|
| 1. Reconcile project instructions | Done | \`AGENTS.md\` and \`PROGRESS.md\` now agree on the phase sequence and current state; stale stop instructions were removed. |
| 2. Route authorization and tenant isolation | Done | Automated matrix covers 213 Worker route declarations and checks platform admin, school admin, teacher, parent and unauthenticated access, including foreign-school IDs. Backend CI passed. |
| 3. Apply the three defaults | Done, with payment workflow deferred | Academic coordinators are read-only; one active school/role is bound to a session; private KV proof-storage keys/access rules are tested. There is no active payment-proof upload/download route yet. |
| 4. Cross-isolate rate limiting | Done | Five built-in Cloudflare Rate Limiting bindings add shared authentication burst limits across isolates in a location. Existing Express windows remain. |
| 5. Secret fingerprints and rotation plan | Blocked pending owner-side fingerprints | Render and Cloudflare APIs reveal names, not secret values. Actual equality cannot be established from this session. Nothing was rotated. |
| 6. Legacy services | Done | Three approved legacy Render services remain suspended, not deleted. \`smartschool-api\` and \`ibno-abbas-backend-testing\` remain active. React testing site remains active. |
| 7. npm audit | Audit done; remediation blocked | Backend: zero vulnerabilities. React frontend: 8 findings (2 critical, 4 high, 2 moderate). Critical/high fixes require major updates or have no fix. |
| 8. Render rewrite and README | Partially done | README now identifies \`dev\`; Render rewrite needs a dashboard action because the connected Render tools cannot add route rules and the service is not Blueprint-managed. |
| 9. Real-flow regression | Automated tests done; owner live tests pending | Backend and frontend CI passed; sample PDFs were generated. Live school data, QR image placement, email delivery and Android browser behavior still need owner verification. |
| 10. Final report | Done | This report and \`PROGRESS.md\` record the remaining actions and risks. |

## What is finished

- All repository work was committed to \`dev\`; \`main\` was left untouched.
- The 213-route authorization/tenant-isolation test matrix passed.
- \`academic_coordinator\` remains read-only for academic data in their own school.
- A user with multiple roles/schools has one active role per session; switching requires selecting the school again.
- Payment-proof storage primitives use the existing \`STUDENT_PHOTOS\` KV binding, private school/uploader-scoped keys, and an uploader-or-same-school-admin access predicate. No public URL is created. The actual payment-proof HTTP workflow is not active yet.
- Shared authentication rate limiting is deployed through native Worker bindings. Limits are 5/minute for school/platform login, 20/minute for parent login, 5/minute for recovery, 10/minute for reset/verification and 10/minute for refresh. Existing Express limits remain.
- \`My-School-BackendI\`, the \`ibnu-abbas\` API and the old \`nextech-testing.onrender.com\` portal remain suspended. They were not deleted.
- The frontend README no longer says the active React Render site tracks \`main\`; it correctly says \`dev\`.
- Frontend CI generated PDF fixtures for all four sample designs. Fourteen-subject reports fit one page; fifteen-subject reports span two pages. The backend API test exercises tenant-owned report data assembly and PDF preview.
- Backend CI and Cloudflare deployment passed. Frontend CI and Render deployment passed.

## Secret and database-role inventory

The service APIs expose names only, not values. These are **name overlaps**, not confirmed shared values:

- \`JWT_SECRET\`: named in the Cloudflare Worker and all four Render backend services.
- \`DATABASE_URL\`: named in all four Render backend services.
- \`DEFAULT_TEACHER_PASSWORD\`: named in all four Render backend services.
- \`GMAIL_APP_PASSWORD\` and \`TEXTFLOW_API_TOKEN\`: named in \`smartschool-api\`, \`ibno-abbas-backend-testing\` and the suspended \`ibnu-abbas\` API.
- \`TEST_ADMIN_PASSWORD\`: named only in \`ibno-abbas-backend-testing\`.
- Cloudflare Worker secret names: \`JWT_SECRET\`, \`BREVO_API_KEY\`.
- Vercel frontend project: zero environment variables. The two Render static sites also report no service environment variables. Render's listing omits linked environment groups.

The Cloudflare Worker Hyperdrive connection uses database \`nextech_sms\` as \`nextech_worker\`. On the Neon dev branch, \`nextech_worker\` has \`BYPASSRLS=false\`, no CREATE DATABASE/ROLE or replication privilege, and 77 table grants (302 privilege rows).

The \`nextech_api\` role is materially more privileged: \`BYPASSRLS=true\`, CREATE DATABASE/ROLE and replication privileges, membership in \`neon_superuser\`, schema CREATE, 77 table grants (539 privilege rows), and admin-option membership in \`nextech_worker\`. No Render \`DATABASE_URL\` could be mapped to this role because the values are hidden. Do not rotate or revoke it until every consumer is identified.

### Safe rotation sequence — not executed

1. Compare keyed fingerprints of sensitive variables in each Render backend environment. Do not infer equal values from equal names.
2. Map each \`DATABASE_URL\` to its actual database role without printing the connection string.
3. After owner approval, stage a least-privilege replacement DB login, update one consumer at a time, health-check it, and revoke the old login only after every consumer is confirmed.
4. Coordinate any \`JWT_SECRET\` change with a dual-key/session-expiry plan; changing it abruptly can invalidate user sessions.
5. Replace Brevo/Gmail/Textflow keys in parallel, test delivery, then revoke old keys.
6. Check whether default/test passwords are used in production before changing them.

The Cloudflare API does not return Worker secret values. A protected, temporary Worker-side fingerprint mechanism would need a separate security approval; it has not been added.

### Render-side HMAC fingerprint procedure

Use the same temporary random key in each Render backend shell. Generate it locally with \`openssl rand -hex 32\`; keep it private and do not send it to ChatGPT. In each service shell, paste the same key at the hidden prompt:

\`\`\`bash
read -s -p "Temporary audit HMAC key: " NEXTECH_AUDIT_HMAC_KEY
echo
export NEXTECH_AUDIT_HMAC_KEY
node - <<'NODE'
const { createHmac } = require('node:crypto');
const key = process.env.NEXTECH_AUDIT_HMAC_KEY;
if (!key || key.length < 32) throw new Error('A 32-character temporary audit key is required.');
const names = [
  'DATABASE_URL',
  'JWT_SECRET',
  'DEFAULT_TEACHER_PASSWORD',
  'TEST_ADMIN_PASSWORD',
  'GMAIL_APP_PASSWORD',
  'TEXTFLOW_API_TOKEN',
];
for (const name of names) {
  const value = process.env[name];
  const fingerprint = value
    ? createHmac('sha256', key).update(value).digest('hex').slice(0, 24)
    : 'MISSING';
  process.stdout.write(name + '\t' + fingerprint + '\n');
}
NODE
unset NEXTECH_AUDIT_HMAC_KEY
\`\`\`

Share only the output lines, never the key or raw environment values. This compares Render variables. Worker-side \`JWT_SECRET\`/ \`BREVO_API_KEY\` fingerprints remain pending a protected temporary method.

## What the remaining risks mean

- **\`nextech_api\` can bypass RLS.** If an application service uses it, database row-level security will not stop a cross-school query. The current Cloudflare Worker uses the safer \`nextech_worker\` role, but Render consumers remain unknown.
- **Cloudflare rate limits are per location and approximate.** They share burst counters across isolates in one location, but an attacker distributed across different locations may exceed the intended limit. This is not a strict global lockout.
- **Frontend dependencies have known advisories.** npm reports 2 critical, 4 high and 2 moderate findings. The available fixes require major updates to jsPDF, Vite, React Router and Zod; xlsx has no fix reported. These upgrades can affect PDFs, routing, validation and spreadsheets, so they need compatibility work.
- **The Render SPA rewrite is missing.** Reloading a nested React URL may return a 404 until the rewrite rule is added.
- **Payment-proof HTTP routes are not active.** The private KV policy is ready for use, but there is no live upload/download flow to test.
- **Automated tests are not the same as a live school session.** CI cannot prove the current user's account, actual school records, provider email delivery, QR scan from a phone or Android cookie persistence.

## Owner actions to finish launch readiness

1. **Render rewrite:** in the [React testing site's Render dashboard](https://dashboard.render.com/static/srv-dcfh28avcj2c73d6965g), add Action **Rewrite**, Source \`/*\`, Destination \`/index.html\`.
2. **Live regression in one session:** sign in as platform admin; sign in as staff by email and phone; generate real-school results in all four templates; publish and scan/verify a QR; upload/view student and staff/parent photos; test parent Tier 3/toggle rules; complete a password reset and confirm the email arrives; repeat the key flows in Android Chrome and reload a nested URL.
3. **Secret fingerprints:** run the Render HMAC procedure above. Decide whether to authorize a temporary protected Worker-side fingerprint endpoint so the Worker \`JWT_SECRET\` and \`BREVO_API_KEY\` can be compared. Do not rotate anything yet.
4. **Major dependency work:** decide when to schedule jsPDF 4.x, Vite 8.x, React Router 7.x and Zod 4.x compatibility upgrades, and what to do about xlsx's no-fix advisory.

## Deferred work

- Build the actual private payment-proof upload/download workflow when the billing feature is ready; continue using KV, with no public URLs and same-school admin/uploader access.
- Map and reduce \`nextech_api\` privileges after all consumers are fingerprinted and identified.
- Consider strict global rate limiting only if required; the current no-new-service binding is intentionally per-location.
- Complete the major frontend dependency upgrades with PDF, routing and spreadsheet regression.
