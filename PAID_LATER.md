# PAID LATER — no paid services are enabled

Last checked: 30 December 2026. This file is a planning list only. It does not approve spending, account upgrades, card entry, paid trials, or new providers.

## Free limits and estimated use

These are planning estimates, not measured production telemetry. Assumptions per school:
- 1,000 Worker requests/day.
- 2,000 database statements/day.
- 2,000 KV reads/day, 10 KV writes/day, and about 50 MB of private photos.
- For a future chat: 100 daily users, 200 messages/day, about 2 KB per message, and 90-day retention.
- For future AI: a proposed cap of 2 suggestions/day per school.

| Service | Current free limit | Estimated use: 1 school | 10 schools | 50 schools | What happens at the limit |
|---|---|---:|---:|---:|---|
| Cloudflare Workers | 100,000 incoming requests/day; 10 ms CPU per invocation. Static asset requests are free. | 1,000 requests/day | 10,000/day | 50,000/day | New Worker requests fail after the daily limit; a request over its CPU allowance fails. Do not switch to Paid automatically. |
| Workers KV (current private photo adapter) | 100,000 reads/day; 1,000 writes/day; 1,000 deletes/day; 1 GB stored. | 2,000 reads/day; 10 writes/day; 50 MB | 20,000 reads; 100 writes; 500 MB | 100,000 reads; 500 writes; 2.5 GB | Further operations of the exhausted type fail until the daily reset. Storage above 1 GB blocks additional storage. At 50 schools, the assumed photo storage is over the free storage limit. |
| Hyperdrive | 100,000 database statements/day. It is included in Workers Free. | 2,000 statements/day | 20,000/day | 100,000/day | Further Hyperdrive statements fail until 00:00 UTC. Cached statements count too. |
| Durable Objects, SQLite only | 100,000 requests/day; 13,000 GB-seconds/day; 5 million SQL rows read/day; 100,000 rows written/day; 5 GB total SQLite storage. | About 100 connections + 200 messages/day (about 110 billable requests); about 200 row reads/writes; 36 MB retained for 90 days | About 1,000 connections + 2,000 messages/day (about 1,100 billable requests); 2,000 row reads/writes; 360 MB | About 5,000 connections + 10,000 messages/day (about 5,500 billable requests); 10,000 row reads/writes; 1.8 GB | The affected operations stop for the day or until storage is freed. Hibernated WebSockets do not consume idle duration. Incoming WebSocket messages use a 20:1 request-count ratio; outgoing messages are not charged as requests. |
| Neon Postgres | 100 CU-hours/month/project; 1 GB Postgres storage/project; 5 GB network transfer/project. No card is required for Free. | 0.5 CU-hours; 50 MB; 100 MB transfer | 5 CU-hours; 500 MB; 1 GB transfer | 25 CU-hours; 2.5 GB; 5 GB transfer | At 100 CU-hours or 5 GB transfer, compute is suspended until the next month. Above 1 GB storage, operations that increase storage fail. The 50-school storage estimate exceeds the free limit. |
| Render | Free web services get 750 instance-hours/workspace/month and spin down after 15 minutes idle. Workspace bandwidth and build-pipeline allowances are shown in the dashboard, not as one fixed public number. Static sites are free but use bandwidth and build minutes. | Shared preview use; not multiplied per school | Same shared site | Same shared site | Exhausted instance-hours suspend free web services. Exhausted bandwidth suspends free services if no payment method exists. Exhausted build minutes stop new builds. The current React preview is a static site; the old backend test service remains suspended. |
| Vercel Hobby | 100 deployments/day, 100 builds/hour, 45 minutes/build, one concurrent deployment. | About 1 deployment/day for the project | Same project-wide allowance | Same project-wide allowance | New deployments are blocked until the limit resets; a build over 45 minutes fails. We batch commits and do not deploy per school. |
| Gemini API, Free | Gemini 3.8 Flash input/output tokens are free on the Free tier. Standard RPM/TPM/RPD limits vary by model and project; check the live project-specific limits in AI Studio. Google does not publish one fixed interactive request quota for every project. | Proposed app cap: 2 requests/day | 20/day | 100/day | Gemini returns a rate-limit/quota error (commonly HTTP 429). The app must show a friendly message and leave manual teacher comments available. No paid fallback. Free-tier data-use terms are a privacy blocker for student-linked information. |

The per-school estimates are intentionally simple. Before scaling beyond a small pilot, compare them with real Cloudflare, Neon, Render and Vercel usage dashboards. In particular, the shared 1 GB KV and 1 GB Neon storage limits need attention before 20 schools at the assumed photo/database sizes.

### Official free-limit references

- https://developers.cloudflare.com/workers/platform/pricing/
- https://developers.cloudflare.com/hyperdrive/platform/pricing/
- https://neon.com/pricing
- https://render.com/docs/free
- https://vercel.com/docs/limits
- https://ai.google.dev/gemini-api/docs/pricing
- https://ai.google.dev/gemini-api/docs/rate-limits

## Items postponed until the owner approves spending

All switches below are planning names. They must be implemented with an adapter and default to OFF before any feature is enabled. When OFF, the UI must say **Coming soon** or explain that the free limit has been reached; it must not expose a provider error.

| Item | Why it may cost money / cheapest option | Free version shipped now | Switch and adapter |
|---|---|---|---|
| R2 photo storage | R2 includes 10 GB-month, 1 million Class A and 10 million Class B operations each month, with free egress. From 1 January 2027, standard storage above the free allowance is about $0.0185/GB-month; Class A is $4.50/million and Class B $0.36/million. R2 activation may ask for billing details; stop if a card or paid plan is required. | Keep the current private KV adapter. Never create public photo URLs. | PHOTO_STORAGE_PROVIDER=kv by default; future R2 adapter remains OFF. Steps: owner approves; confirm no card/paid plan is required; create a private bucket; add an R2 adapter; copy and verify existing files; test private reads, JPEG limits and school isolation; then switch the provider. Never delete the KV originals until the owner approves a verified migration. |
| SMS chat alerts | A local Nigerian SMS gateway such as Arkesel is pay-per-segment. Use roughly ₦5–₦10 per SMS segment only as a planning estimate; confirm the live Nigeria rate and DND/route rules before purchase. | In-app unread badge only. No SMS is sent. | CHAT_SMS_ALERTS_ENABLED=false; SmsProvider adapter. Steps: owner approves a written price estimate; approve sender ID; obtain API credentials outside chat; add a Worker secret; set per-school daily caps and opt-in; test on owner-controlled numbers; enable only after a cost test. |
| WhatsApp chat alerts | Direct Meta WhatsApp Cloud API is usually cheaper than a reseller because it avoids a reseller's platform fee, but Meta charges by delivered message category and country. Each business phone number has 1,000 free service messages/month; from message 1,001 service messages are chargeable. Without a payment method, messages beyond the free tier are not delivered. The Nigeria rate card must be checked at activation. | Existing manual WhatsApp contact link only. No automated WhatsApp messages. | CHAT_WHATSAPP_ALERTS_ENABLED=false; WhatsAppProvider adapter. Steps: owner approves; verify Nigeria rate card and payment-method requirement; register and verify a business number; create approved templates; add secrets; test consent, delivery receipts, opt-outs and caps; then enable. Do not add a payment method without explicit approval. |
| Email chat alerts | Use the existing email adapter only if its current free allowance is confirmed. A hosted business mailbox may cost about $1–$7 per mailbox/user/month depending on provider and country. | In-app unread badge only. Existing password-reset/transactional email is separate. | CHAT_EMAIL_ALERTS_ENABLED=false; EmailAlertProvider adapter. Steps: confirm current provider and free quota; owner approves any paid mailbox; configure domain authentication (SPF, DKIM, DMARC); add secrets; test suppression, bounce handling and per-school limits; enable only after approval. |
| Live online payments | Paystack Nigeria standard local pricing is generally 1.5% + ₦100, capped at ₦2,000. Eligible educational institutions may qualify for a lower 0.7% fee capped at ₦1,500; eligibility must be confirmed with Paystack. Fees are per successful transaction, not a free payment method. | Bank transfer and manual school-payment reconciliation. | LIVE_PAYMENTS_ENABLED=false, PAYMENTS_PROVIDER=manual_transfer; future PaymentProvider. Steps: owner approves; confirm school/merchant eligibility and fees; complete KYC; create test keys; verify webhook signatures and reconciliation; test refunds/duplicate callbacks; only then enable live keys. |
| Paid AI | Gemini 3.8 Flash paid Standard pricing is $0.75/1M input tokens and $3.75/1M output tokens through 31 December 2026; from 1 January 2027 it becomes $1.50/$7.50. Do not enable Cloud Billing or a paid Gemini tier now. | AI comment suggestions stay OFF. Teachers write comments by hand. | AI_COMMENT_SUGGESTIONS_ENABLED=false; AiCommentProvider. Steps: legal review; verify current Gemini terms, free-tier data use and age rules; approve a model and budget; implement the personal-data filter and tests; store the key only as a Worker secret; add per-school/day/month caps and a small cache; test failure behavior; enable only after explicit approval. |
| Paid real-time capacity | Durable Objects SQLite works on Workers Free within the limits above. If the free limits are exceeded, Workers Paid starts at $5/month plus usage. No upgrade is approved. | Slow polling: 30 seconds while chat is open, slower in background, none while hidden. | CHAT_REALTIME_ENABLED=false; ChatTransport adapter. Steps: owner approves; check actual free usage; price the upgrade; confirm card/billing requirement; set spending limits; then enable the WebSocket relay. Polling remains the fallback. |
| Hosting upgrades | Cloudflare Workers Paid starts at $5/month; Render Starter is about $7/month per service; Vercel Pro is about $20/month per paid seat; Neon Launch is usage-based (about $0.106/CU-hour and $0.35/GB-month). These are separate services and costs can add up. | Keep the existing free Cloudflare, Neon, Render and Vercel allocations. | No application switch. Infrastructure change requires a separate owner approval, current quote, spend cap, backup and rollback plan. Never upgrade automatically. |
| Domain and business email | Budget about $10–$20/year for a .com domain and about $1–$7 per mailbox/user/month for business email. Actual renewal, tax and country pricing must be checked before purchase. | Current platform subdomains and existing Gmail address. | Use environment settings such as PUBLIC_APP_URL, FRONTEND_URL, allowed origins and the existing email adapter. Steps: owner approves domain and mailbox costs; buy domain; configure DNS; add SPF/DKIM/DMARC; verify HTTPS; update app URLs/CORS/reset links; test mail delivery; then switch contact address. |

## Switch and adapter rules

1. Every paid provider switch starts OFF and has no implicit fallback to a paid provider.
2. Missing keys, exhausted free quotas, provider outages and disabled switches return a friendly state such as **Coming soon** or **Try again later**.
3. No browser-side provider secrets. Keys belong in Worker secrets.
4. Do not add a new Worker, database, paid plan, payment method, card, paid add-on or dependency without the owner's separate approval.
5. A free allowance is not permission to activate a service if its setup asks for a payment method. Stop and ask first.
6. Never silently switch a school to a paid plan or pass a provider bill to a school.


## Subscription renewal and expiry — deferred items (31 December 2026)

| Item | Current safe implementation | Deferred work |
|---|---|---|
| Online card/checkout payments | Bank transfer with manual Platform Admin confirmation. | Paystack/Flutterwave or another online payment provider, checkout, webhooks, refunds and reconciliation. Requires owner approval of fees, KYC and payment method. |
| In-app proof upload | No proof upload. Schools submit the invoice reference and send transfer proof through the WhatsApp contact configured in src/config/billingSettings.js. | Private proof upload, file validation, storage retention, access controls and moderation. Requires owner approval; do not add R2 or a new storage service. |
| Email lifecycle reminders | In-app notices only. | Brevo lifecycle emails are skipped. Brevo Free includes 300 email sends per day, and marketing and transactional emails use the same email credits; the connected account reported 298 credits remaining at inspection. The daily quota is not reserved for lifecycle reminders. [Brevo's current Free-plan limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan). Reconsider only after checking live quota at send time and obtaining owner approval. |

No email reminder, online checkout, proof upload, paid provider, new Worker, database or dependency is activated by this project.
