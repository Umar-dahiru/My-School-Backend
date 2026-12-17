import test from 'node:test';
import assert from 'node:assert/strict';
import { runWithTenantContext } from '../src/db.js';
import { describeSheet } from '../src/routes/results.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';

test('result sheet descriptions use the active transaction client when supplied', async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      return {
        rows: [{ name: sql.includes('from classes') ? 'Primary 5' : 'Mathematics' }],
      };
    },
  };

  const description = await runWithTenantContext(SCHOOL_ID, () => describeSheet({
    classId: '22222222-2222-4222-8222-222222222222',
    subjectId: '33333333-3333-4333-8333-333333333333',
    year: '2026/2027',
    term: 'First Term',
  }, client));

  assert.equal(description, 'Primary 5, Mathematics, First Term 2026/2027');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => call.params), [
    [SCHOOL_ID, '22222222-2222-4222-8222-222222222222'],
    [SCHOOL_ID, '33333333-3333-4333-8333-333333333333'],
  ]);
});
