import test from 'node:test';
import assert from 'node:assert/strict';
import { currentTenantId, runWithTenantContext } from '../src/db.js';
import { isRunning, scheduleTenantJob } from '../src/services/channelJobs.js';

const SCHOOL_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCHOOL_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('background delivery work captures and re-establishes its originating school context', async () => {
  let finish;
  let fail;
  const completed = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });

  runWithTenantContext(SCHOOL_A, () => {
    assert.equal(scheduleTenantJob('test', 'announcement-1', async () => {
      try {
        assert.equal(currentTenantId(), SCHOOL_A);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(currentTenantId(), SCHOOL_A);
        finish();
      } catch (error) {
        fail(error);
      }
    }), true);

    assert.equal(isRunning('test', 'announcement-1'), true);
  });

  runWithTenantContext(SCHOOL_B, () => {
    assert.equal(isRunning('test', 'announcement-1'), false);
  });

  await completed;
});

test('delivery jobs cannot be scheduled without a school tenant context', () => {
  assert.throws(
    () => scheduleTenantJob('test', 'announcement-2', async () => {}),
    /school context is required/i
  );
  assert.equal(isRunning('test', 'announcement-2'), false);
});

test('same channel and announcement can run independently for two school tenants', async () => {
  const observed = [];
  let finishA;
  let finishB;
  const doneA = new Promise((resolve) => { finishA = resolve; });
  const doneB = new Promise((resolve) => { finishB = resolve; });

  runWithTenantContext(SCHOOL_A, () => {
    assert.equal(scheduleTenantJob('test', 'shared-announcement', async () => {
      observed.push(currentTenantId());
      finishA();
    }), true);
  });

  runWithTenantContext(SCHOOL_B, () => {
    assert.equal(scheduleTenantJob('test', 'shared-announcement', async () => {
      observed.push(currentTenantId());
      finishB();
    }), true);
  });

  await Promise.all([doneA, doneB]);
  assert.deepEqual(observed.sort(), [SCHOOL_A, SCHOOL_B].sort());
});
