

# PRE-LAUNCH CHECKLIST

## 1. What I must test

- [ ] Sign in as platform admin.
- [ ] Sign in as school staff using email, then sign in using phone.
- [ ] Generate real-school results using all four templates. Check comments, signatures, footer and QR placement.
- [ ] Publish a result, scan its QR code with a phone, and confirm the verification page shows the correct school, student, class, term and session.
- [ ] Upload and view student photos and staff, admin and parent profile photos. Check the parent Tier 3 and school-toggle rules.
- [ ] Request a password reset, receive the email and complete the reset.
- [ ] On Android Chrome, check that login stays active, refresh works and reloading a nested page does not show a 404.

## 2. What must be done before the first real school

- [ ] Rotate all secrets: database credentials, JWT secrets, email/API keys, and any default or test passwords. First identify every service using each value, then rotate in a planned order and test each service. Do not leave old credentials active.
- [ ] Restrict nextech_api to the minimum permissions needed, or retire it after every service using it has moved to a safer database role. It currently has powerful database permissions and can bypass row-level security.
- [ ] Review smartschool-api and ibno-abbas-backend-testing. Suspend them if they are not needed; otherwise document their purpose, owner, users and secrets. Do not suspend a service that still handles a required live task.
- [ ] Upgrade frontend dependencies one library at a time. Start with the libraries that have critical or high security findings. After each update, run the full tests and generate/inspect PDFs using all four report templates before moving to the next library.
- [ ] Create a separate production environment with its own production configuration, secrets and database. Confirm the production app cannot accidentally use the development database or development credentials.
- [ ] If I have a payment card and approve the storage cost, move student and profile photos from the current storage to a private R2 bucket. Keep access private and serve photos only through authorized application requests. If there is no card or no approval, keep the existing storage for now.

## 3. What can wait

- [ ] Build the private payment-proof upload and download feature when the billing workflow is ready.
- [ ] Consider stricter worldwide rate limiting if the current Cloudflare per-location limits are not enough.
- [ ] Add stronger account lockout rules after launch requirements are clear.
- [ ] Expand academic_coordinator permissions only after the school defines exactly what this role should be allowed to change.
- [ ] Improve monitoring, reports and other non-essential features after the first school is operating safely.
