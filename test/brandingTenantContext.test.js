import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPublicBranding } from '../src/routes/branding.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const SCHOOL_DOMAIN = 'tenant-a.nextech.test';

test('public branding resolves a verified domain then reads settings inside its tenant context', async () => {
  const calls = [];
  const contexts = [];
  const brand = { schoolName: 'Nextech Academy', shortName: 'Nextech', logo: 'data:image/png;base64,AA==' };

  const result = await loadPublicBranding(SCHOOL_DOMAIN, true, {
    async resolveSchoolByHostname(hostname) {
      calls.push({ type: 'resolve', hostname, tenant: contexts.at(-1) || null });
      return { id: SCHOOL_ID };
    },
    async queryOne(sql, params) {
      calls.push({ type: 'query', sql, params, tenant: contexts.at(-1) || null });
      return brand;
    },
    async runWithTenantContext(schoolId, callback) {
      contexts.push(schoolId);
      try { return await callback(); }
      finally { contexts.pop(); }
    },
  });

  assert.deepEqual(result, brand);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { type: 'resolve', hostname: SCHOOL_DOMAIN, tenant: null });
  assert.match(calls[1].sql, /from settings where school_id = \$1/);
  assert.equal(calls[1].tenant, SCHOOL_ID);
  assert.deepEqual(calls[1].params, [SCHOOL_ID]);
});

test('public branding returns not found for an unknown or inactive domain', async () => {
  let tenantContextCalls = 0;
  await assert.rejects(
    () => loadPublicBranding(SCHOOL_DOMAIN, true, {
      async resolveSchoolByHostname() { return undefined; },
      async queryOne() { throw new Error('Settings query must not run'); },
      async runWithTenantContext() { tenantContextCalls += 1; },
    }),
    /School not found or inactive/
  );
  assert.equal(tenantContextCalls, 0);
});

test('public branding returns not found when the selected school has no settings row', async () => {
  await assert.rejects(
    () => loadPublicBranding(SCHOOL_DOMAIN, false, {
      async resolveSchoolByHostname() { return { id: SCHOOL_ID }; },
      async queryOne() { return undefined; },
      async runWithTenantContext(schoolId, callback) {
        assert.equal(schoolId, SCHOOL_ID);
        return callback();
      },
    }),
    /School branding is not configured/
  );
});
