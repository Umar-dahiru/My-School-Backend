import test from 'node:test';
import assert from 'node:assert/strict';
import { clientIpKeyGenerator } from '../src/utils/clientIp.js';

test('uses Cloudflare edge client IPv4 when the Worker bridge has no req.ip', () => {
  const req = {
    ip: undefined,
    socket: { remoteAddress: '127.0.0.1' },
    get(name) { return name === 'cf-connecting-ip' ? '203.0.113.10' : null; },
  };
  assert.equal(clientIpKeyGenerator(req), 'ipv4:203.0.113.10');
});

test('groups IPv6 privacy addresses by /64', () => {
  const key = (ip) => clientIpKeyGenerator({ ip, get() { return null; } });
  assert.equal(key('2001:db8:abcd:12::1'), key('2001:db8:abcd:12::ffff'));
  assert.notEqual(key('2001:db8:abcd:12::1'), key('2001:db8:abcd:13::1'));
});

test('uses Express resolved IP for the legacy Render runtime', () => {
  const req = { ip: '203.0.113.11', get() { return null; } };
  assert.equal(clientIpKeyGenerator(req), 'ipv4:203.0.113.11');
});

test('normalizes IPv4-mapped IPv6 addresses to the IPv4 bucket', () => {
  const req = { ip: '::ffff:203.0.113.10', get() { return null; } };
  assert.equal(clientIpKeyGenerator(req), 'ipv4:203.0.113.10');
});

test('uses a safe shared fallback only when no client IP is available', () => {
  const req = { ip: undefined, socket: {}, get() { return null; } };
  assert.equal(clientIpKeyGenerator(req), 'unknown');
});
