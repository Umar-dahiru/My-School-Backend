import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currentTenantId, currentPlatformContext, runWithTenantContext, runWithTenantIdentityLookup, runWithPlatformContext } from '../src/db.js';

const SCHOOL_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCHOOL_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('tenant context requires a school ID', () => {
  assert.throws(() => runWithTenantContext('', () => {}), /school ID is required/);
  assert.throws(() => runWithTenantContext(null, () => {}), /school ID is required/);
});

test('nested work may retain but may not switch the active school', async () => {
  await runWithTenantContext(SCHOOL_A, async () => {
    assert.equal(currentTenantId(), SCHOOL_A);
    await runWithTenantContext(SCHOOL_A, async () => {
      assert.equal(currentTenantId(), SCHOOL_A);
    });
    assert.throws(
      () => runWithTenantContext(SCHOOL_B, () => {}),
      /Attempted to switch school context/
    );
    assert.equal(currentTenantId(), SCHOOL_A);
  });
  assert.equal(currentTenantId(), null);
});

test('concurrent asynchronous request contexts do not leak between schools', async () => {
  let releaseA;
  const gateA = new Promise((resolve) => { releaseA = resolve; });

  const taskA = runWithTenantContext(SCHOOL_A, async () => {
    await gateA;
    return currentTenantId();
  });
  const taskB = runWithTenantContext(SCHOOL_B, async () => {
    await Promise.resolve();
    return currentTenantId();
  });

  assert.equal(await taskB, SCHOOL_B);
  releaseA();
  assert.equal(await taskA, SCHOOL_A);
  assert.equal(currentTenantId(), null);
});

test('tenant-aware database helpers use transaction-local RLS context and always release connections', () => {
  const source = readFileSync(new URL('../src/db.js', import.meta.url), 'utf8');
  assert.match(source, /select set_config\('app\.tenant_id', \$1, true\)/);
  assert.match(source, /client\.query\('BEGIN'\)/);
  assert.match(source, /client\.query\('COMMIT'\)/);
  assert.match(source, /client\.query\('ROLLBACK'\)/);
  assert.match(source, /client\.release\(\)/);
});

test('global identity lookup is an explicit nested context for one school', async () => {
  await runWithTenantContext(SCHOOL_A, async () => {
    assert.equal(currentTenantId(), SCHOOL_A);
    await runWithTenantIdentityLookup(SCHOOL_A, async () => {
      assert.equal(currentTenantId(), SCHOOL_A);
    });
    assert.equal(currentTenantId(), SCHOOL_A);
    assert.throws(() => runWithTenantIdentityLookup(SCHOOL_B, () => {}), /switch school context/);
  });
  assert.equal(currentTenantId(), null);
});

test('platform context is explicit and cannot be entered from a school tenant', async () => {
  await runWithPlatformContext(async () => {
    assert.equal(currentPlatformContext(), true);
    assert.equal(currentTenantId(), null);
    await runWithPlatformContext(async () => assert.equal(currentPlatformContext(), true));
  });
  assert.equal(currentPlatformContext(), false);
  await runWithTenantContext(SCHOOL_A, async () => {
    assert.throws(() => runWithPlatformContext(() => {}), /cannot be entered from a school tenant/);
  });
});

test('database helpers set transaction-local identity and platform flags', () => {
  const source = readFileSync(new URL('../src/db.js', import.meta.url), 'utf8');
  assert.match(source, /set_config\('app\.identity_lookup', 'true', true\)/);
  assert.match(source, /set_config\('app\.platform_auth', 'true', true\)/);
});
