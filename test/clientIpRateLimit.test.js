import test from 'node:test';
import assert from 'node:assert/strict';
import { ipKeyGenerator } from 'express-rate-limit';
import { clientIpKeyGenerator } from '../src/utils/clientIp.js';

test('uses Cloudflare edge client IP when the Worker bridge has no req.ip', () => {
  const req = {
    ip: undefined,
    socket: { remoteAddress: '127.0.0.1' },
    get(name) { return name === 'cf-connecting-ip' ? '2001:db8:abcd:12::1' : null; },
  };
  assert.equal(clientIpKeyGenerator(req), ipKeyGenerator('2001:db8:abcd:12::1'));
});

test('uses Express resolved IP for the legacy Render runtime', () => {
  const req = {
    ip: '203.0.113.10',
    socket: { remoteAddress: '127.0.0.1' },
    get() { return null; },
  };
  assert.equal(clientIpKeyGenerator(req), ipKeyGenerator('203.0.113.10'));
});

test('uses a safe shared fallback only when no client IP is available', () => {
  const req = { ip: undefined, socket: {}, get() { return null; } };
  assert.equal(clientIpKeyGenerator(req), 'unknown');
});
