# Nextech SMS — School Domain Routing Runbook

## Purpose

Nextech identifies a school from the verified hostname of the browser application. School staff sign in with **email and password only**. A school code remains an internal platform identifier and is not required in the school login payload.

## Request flow

1. The browser opens the school's registered domain, for example `school.example.com`.
2. The browser calls the Nextech API. Its browser-generated `Origin` header identifies the frontend hostname.
3. CORS checks whether that hostname belongs to an active school domain whose verification status is `verified`.
4. `POST /api/auth/login` resolves the same hostname under the restricted `app.domain_lookup` PostgreSQL context.
5. The backend checks the user's active membership in that school and issues a token containing the resolved `schoolId` and `membershipId`.
6. All subsequent school API requests use the signed token's tenant identity; the client cannot switch schools by changing a request field.

The API does not use an untrusted request body, query parameter, or arbitrary forwarded-host header to select the school.

## Registering a school domain

Only a platform administrator can manage school domains.

### 1. Add a domain

`POST /api/platform/schools/:schoolId/domains`

Example body:

```json
{
  "hostname": "school.example.com",
  "domainKind": "custom"
}
```

The API creates the domain in `pending` verification state and returns a DNS TXT challenge:

- Record type: `TXT`
- Record name: `_nextech-verify.school.example.com`
- Record value: the returned `verificationToken`

The hostname must not include a URL scheme, path, port, or whitespace.

### 2. Verify ownership

The platform operator must confirm the TXT record exists using an authoritative DNS lookup. The API does not claim to perform this DNS lookup automatically.

After external verification, a platform administrator can mark the domain verified:

`PATCH /api/platform/schools/:schoolId/domains/:domainId`

```json
{
  "verificationStatus": "verified",
  "reason": "Confirmed the DNS TXT challenge.",
  "isPrimary": true
}
```

Only an active, verified domain can be marked primary. Domain changes are recorded in the platform audit log. A pending, rejected, or disabled domain cannot resolve a school or receive dynamic CORS approval.

### 3. Configure frontend hosting

The school's hostname must serve the Nextech frontend. Configure that hostname in the frontend hosting provider and point its DNS records to the provider's prescribed target. Do not assume a wildcard subdomain is configured until the hosting provider confirms it.

The frontend API URL must point to the deployed Nextech Cloudflare Worker API. The browser will automatically send the school's Origin header; do not add a user-editable school-code field or hard-code a school identifier into login requests.

## Public branding and email logos

- Browser branding at `GET /api/public/branding` resolves the verified browser Origin.
- Browser logo requests at `GET /api/public/logo` resolve the verified browser Origin.
- Server-to-server email logo requests may continue using the public `schoolCode` query parameter because email providers do not send a browser Origin. This fallback returns only public branding and does not authenticate a user.

## Security controls

- `school_domains` has forced RLS.
- Pre-authentication hostname resolution uses the narrow `app.domain_lookup` context.
- Domain writes require platform authorization.
- `school_code_history` has forced RLS and is visible only in the relevant tenant or platform context.
- Unknown, unverified, inactive, or suspended domains fail closed.
- School API authorization after login relies on the signed token and active membership revalidation, not on the Origin header.

## Production readiness prerequisites

- Apply migration `20261216_nextech_school_domains.sql` after its PostgreSQL integration tests pass.
- Create the first platform administrator and provision a school.
- Register and externally verify that school's frontend hostname.
- Configure the hostname in Vercel (or the selected frontend host) and DNS.
- Update the frontend API URL to the verified Cloudflare Worker endpoint only after domain routing is ready.

## Deployment smoke test

The Cloudflare deployment workflow performs a post-deploy request to `/api/health/db`. It requires the application database connection, core school schema, verified-domain table, and report-card fee table to be available before the deployment job is considered successful.
