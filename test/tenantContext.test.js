import test from 'node:test';
import assert from 'node:assert/strict';
import { currentTenantId, runWithTenantContext } from '../src/db.js';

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
