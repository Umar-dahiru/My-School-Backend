import { randomBytes } from 'node:crypto';

/** Create an unguessable 256-bit bearer token for one report-card issue. */
export function createReportVerificationToken() {
  return randomBytes(32).toString('base64url');
}
