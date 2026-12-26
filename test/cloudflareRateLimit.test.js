import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudflareRateLimit } from '../src/utils/cloudflareRateLimit.js';
import { runWithWorkerBindings } from '../src/utils/cloudflareBindings.js';

function makeRequest(ip = '203.0.113.10') {
  return { ip, get: () => undefined, headers: {}, socket: {} };
}

function invoke(middleware, req = makeRequest()) {
  const response = {
    statusCode: 200,
    headers: {},
    body: null,
    set(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let nextValue;
  return Promise.resolve(middleware(req, response, (error) => {
    nextValue = error || 'next';
  })).then(() => ({ response, nextValue }));
}

test('the shared limiter uses one binding counter across separate isolate contexts', async () => {
  const counts = new Map();
  const keys = [];
  const binding = {
    async limit({ key }) {
      keys.push(key);
      const count = (counts.get(key) || 0) + 1;
      counts.set(key, count);
      return { success: count <= 1 };
    },
  };
  const middleware = cloudflareRateLimit('AUTH_LIMITER', 'school-login');

  const first = await runWithWorkerBindings({ AUTH_LIMITER: binding }, () => invoke(middleware));
  const second = await runWithWorkerBindings({ AUTH_LIMITER: binding }, () => invoke(middleware));

  assert.equal(first.nextValue, 'next');
  assert.equal(second.response.statusCode, 429);
  assert.equal(second.response.headers['retry-after'], '60');
  assert.deepEqual(keys, ['school-login:ipv4:203.0.113.10', 'school-login:ipv4:203.0.113.10']);
});

test('separate client IPs receive separate shared buckets', async () => {
  const keys = [];
  const binding = { async limit({ key }) { keys.push(key); return { success: true }; } };
  const middleware = cloudflareRateLimit('AUTH_LIMITER', 'parent-login');
  await runWithWorkerBindings({ AUTH_LIMITER: binding }, () => invoke(middleware, makeRequest('203.0.113.10')));
  await runWithWorkerBindings({ AUTH_LIMITER: binding }, () => invoke(middleware, makeRequest('203.0.113.11')));
  assert.deepEqual(keys, ['parent-login:ipv4:203.0.113.10', 'parent-login:ipv4:203.0.113.11']);
});

test('local Node and Render execution falls back to the existing Express limiter', async () => {
  const result = await runWithWorkerBindings({}, () => invoke(cloudflareRateLimit('AUTH_LIMITER', 'login')));
  assert.equal(result.nextValue, 'next');
  assert.equal(result.response.statusCode, 200);
});

test('a failing Cloudflare binding fails closed with a retryable service error', async () => {
  const binding = { async limit() { throw new Error('binding unavailable'); } };
  const result = await runWithWorkerBindings({ AUTH_LIMITER: binding }, () => invoke(cloudflareRateLimit('AUTH_LIMITER', 'login')));
  assert.equal(result.nextValue.status, 503);
  assert.match(result.nextValue.message, /Rate limiting is temporarily unavailable/);
});
