import test from 'node:test';
import assert from 'node:assert/strict';
import { LOGIN_RATE_LIMIT } from '../src/routes/auth.js';

test('school and platform login attempts are limited to five requests per IP per minute', () => {
  assert.equal(LOGIN_RATE_LIMIT.windowMs, 60 * 1000);
  assert.equal(LOGIN_RATE_LIMIT.limit, 5);
  assert.equal(LOGIN_RATE_LIMIT.standardHeaders, true);
  assert.equal(LOGIN_RATE_LIMIT.legacyHeaders, false);
});
