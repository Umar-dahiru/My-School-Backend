import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPublicBranding } from '../src/routes/branding.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';

test('public branding resolves the school globally then reads settings inside its tenant context', async () => {
  const calls = [];
  const contexts = [];
  const brand = { schoolName: 'Nextech Academy', shortName: 'Nextech', logo: 'data:image/png;base64,AA==' };

  const result = await loadPublicBranding('NXT-ABC234', true, {
    async queryOne(sql, params) {
      calls.push({ sql, params, tenant: contexts.at(-1) || null });
      if (sql.includes('from schools')) return { id: SCHOOL_ID };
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
  assert.match(calls[0].sql, /from schools/);
  assert.equal(calls[0].tenant, null);
  assert.match(calls[1].sql, /from settings where school_id = \$1/);
  assert.equal(calls[1].tenant, SCHOOL_ID);
  assert.deepEqual(calls[1].params, [SCHOOL_ID]);
});

test('public branding returns not found for an unknown or inactive school code', async () => {
  let tenantContextCalls = 0;
  await assert.rejects(
    () => loadPublicBranding('NXT-ABC234', true, {
      async queryOne() { return undefined; },
      async runWithTenantContext() { tenantContextCalls += 1; },
    }),
    /School not found or inactive/
  );
  assert.equal(tenantContextCalls, 0);
});

test('public branding returns not found when the selected school has no settings row', async () => {
  await assert.rejects(
    () => loadPublicBranding('NXT-ABC234', false, {
      async queryOne(sql) {
        return sql.includes('from schools') ? { id: SCHOOL_ID } : undefined;
      },
      async runWithTenantContext(schoolId, callback) {
        assert.equal(schoolId, SCHOOL_ID);
        return callback();
      },
    }),
    /School branding is not configured/
  );
});
