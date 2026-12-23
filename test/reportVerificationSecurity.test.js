import test from 'node:test';
import assert from 'node:assert/strict';
import { createReportVerificationToken } from '../src/utils/reportVerificationToken.js';
import { REPORT_VERIFICATION_RATE_LIMIT } from '../src/routes/reportVerification.js';

test('report verification tokens are random 256-bit base64url strings', () => {
  const first = createReportVerificationToken();
  const second = createReportVerificationToken();
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.match(second, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
});

test('public report verification is rate limited to 30 requests per IP per 15 minutes', () => {
  assert.equal(REPORT_VERIFICATION_RATE_LIMIT.windowMs, 15 * 60 * 1000);
  assert.equal(REPORT_VERIFICATION_RATE_LIMIT.limit, 30);
  assert.equal(REPORT_VERIFICATION_RATE_LIMIT.standardHeaders, true);
  assert.equal(REPORT_VERIFICATION_RATE_LIMIT.legacyHeaders, false);
});
