import test from 'node:test';
import assert from 'node:assert/strict';
import { clientIpKeyGenerator } from '../src/utils/clientIp.js';
import { PARENT_AUTH_RATE_LIMIT_OPTIONS, PARENT_EMAIL_VERIFICATION_POLICY } from '../src/routes/parentAuth.js';
import { PUBLIC_SCHOOL_APPLICATION_RATE_LIMIT } from '../src/routes/publicSchoolApplications.js';
import { AUTH_REFRESH_RATE_LIMIT_OPTIONS } from '../src/routes/auth.js';

test('uses Cloudflare edge client IPv4 when the Worker bridge has no req.ip', () => {
  const previous = process.env.CLOUDFLARE_WORKER;
  process.env.CLOUDFLARE_WORKER = 'true';
  const req = {
    ip: undefined,
    socket: { remoteAddress: '127.0.0.1' },
    get(name) { return name === 'cf-connecting-ip' ? '203.0.113.10' : null; },
  };
  assert.equal(clientIpKeyGenerator(req), 'ipv4:203.0.113.10');
  if (previous === undefined) delete process.env.CLOUDFLARE_WORKER;
  else process.env.CLOUDFLARE_WORKER = previous;
});

test('groups IPv6 privacy addresses by /64', () => {
  const key = (ip) => clientIpKeyGenerator({ ip, get() { return null; } });
  assert.equal(key('2001:db8:abcd:12::1'), key('2001:db8:abcd:12::ffff'));
  assert.notEqual(key('2001:db8:abcd:12::1'), key('2001:db8:abcd:13::1'));
});

test('ignores spoofable Cloudflare headers in the legacy Render runtime', () => {
  const previous = process.env.CLOUDFLARE_WORKER;
  delete process.env.CLOUDFLARE_WORKER;
  const req = { ip: '203.0.113.11', socket: { remoteAddress: '127.0.0.1' }, get(name) { return name === 'cf-connecting-ip' ? '198.51.100.77' : null; } };
  assert.equal(clientIpKeyGenerator(req), 'ipv4:203.0.113.11');
  if (previous !== undefined) process.env.CLOUDFLARE_WORKER = previous;
});

test('normalizes IPv4-mapped IPv6 addresses to the IPv4 bucket', () => {
  const req = { ip: '::ffff:203.0.113.10', get() { return null; } };
  assert.equal(clientIpKeyGenerator(req), 'ipv4:203.0.113.10');
});

test('uses a safe shared fallback only when no client IP is available', () => {
  const req = { ip: undefined, socket: {}, get() { return null; } };
  assert.equal(clientIpKeyGenerator(req), 'unknown');
});


test('all Parent Portal auth and recovery limiters use the Cloudflare-aware client IP key', () => {
  for (const [name, options] of Object.entries(PARENT_AUTH_RATE_LIMIT_OPTIONS)) {
    assert.equal(options.keyGenerator, clientIpKeyGenerator, `${name} limiter must key by the real client IP`);
    assert.equal(options.standardHeaders, true);
    assert.equal(options.legacyHeaders, false);
  }
});

test('Parent email verification uses the documented ten-minute, three-attempt policy', () => {
  assert.deepEqual(PARENT_EMAIL_VERIFICATION_POLICY, {
    expiresMinutes: 10,
    maxAttempts: 3,
  });
});

test('public school registration rate limit uses the Cloudflare-aware client IP key', () => {
  assert.equal(PUBLIC_SCHOOL_APPLICATION_RATE_LIMIT.keyGenerator, clientIpKeyGenerator);
  assert.equal(PUBLIC_SCHOOL_APPLICATION_RATE_LIMIT.windowMs, 60 * 60 * 1000);
  assert.equal(PUBLIC_SCHOOL_APPLICATION_RATE_LIMIT.limit, 5);
});

test('refresh limiter isolates sessions behind a shared school NAT', () => {
  const request = (cookie) => ({
    ip: '203.0.113.10',
    headers: { cookie: `nextech_refresh_school=${cookie}` },
    get(name) { return name === 'x-nextech-session-type' ? 'school_member' : null; },
  });
  const first = AUTH_REFRESH_RATE_LIMIT_OPTIONS.keyGenerator(request('session-one'));
  const second = AUTH_REFRESH_RATE_LIMIT_OPTIONS.keyGenerator(request('session-two'));
  assert.notEqual(first, second);
  assert.equal(first, AUTH_REFRESH_RATE_LIMIT_OPTIONS.keyGenerator(request('session-one')));
  assert.equal(AUTH_REFRESH_RATE_LIMIT_OPTIONS.limit, 10);
  assert.equal(AUTH_REFRESH_RATE_LIMIT_OPTIONS.windowMs, 15 * 60 * 1000);
});
