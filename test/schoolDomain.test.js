import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hostnameFromOrigin,
  normalizeHostname,
  resolveSchoolByHostname,
} from '../src/utils/schoolDomain.js';

test('hostnameFromOrigin accepts HTTP(S) origins and normalizes the hostname', () => {
  assert.equal(hostnameFromOrigin('https://School-A.Nextech.Test:8443'), 'school-a.nextech.test');
  assert.equal(hostnameFromOrigin('http://school.example.test/ignored/path'), 'school.example.test');
});

test('hostnameFromOrigin rejects missing, opaque, malformed, and non-HTTP origins', () => {
  for (const origin of [undefined, '', 'null', 'ftp://school.example.test', 'https://school.example.test/path', 'not a URL']) {
    assert.equal(hostnameFromOrigin(origin), '');
  }
});

test('normalizeHostname rejects URL components and malformed hostnames', () => {
  assert.equal(normalizeHostname(' School-A.Nextech.Test. '), 'school-a.nextech.test');
  for (const hostname of ['https://school.example.test', 'school.example.test/path', 'bad host.test', '.example.test', 'example..test', '-bad.example.test', 'bad-.example.test', 'localhost']) {
    assert.equal(normalizeHostname(hostname), '');
  }
});

test('resolveSchoolByHostname uses the restricted domain lookup context and normalized host', async () => {
  const calls = [];
  const expected = { id: 'school-a', name: 'School A', school_code: 'NXT-AAAAAA', status: 'active' };
  const result = await resolveSchoolByHostname('SCHOOL-A.NEXTECH.TEST.', {
    runWithSchoolDomainLookupContext: async (callback) => {
      calls.push('context');
      return callback();
    },
    queryOne: async (sql, params) => {
      calls.push({ sql, params });
      return expected;
    },
  });

  assert.equal(result, expected);
  assert.equal(calls[0], 'context');
  assert.deepEqual(calls[1].params, ['school-a.nextech.test']);
  assert.match(calls[1].sql, /verification_status = 'verified'/);
  assert.match(calls[1].sql, /s\.status = 'active'/);
});

test('resolveSchoolByHostname fails closed for an invalid hostname without querying', async () => {
  let queried = false;
  const result = await resolveSchoolByHostname('https://bad.example.test', {
    queryOne: async () => { queried = true; return null; },
    runWithSchoolDomainLookupContext: async (callback) => callback(),
  });
  assert.equal(result, null);
  assert.equal(queried, false);
});
