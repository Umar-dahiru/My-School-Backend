import test from 'node:test';
import assert from 'node:assert/strict';
import { SqlFilter } from '../src/utils/filters.js';

test('reuses one bound value for repeated placeholders', () => {
  const filter = new SqlFilter();
  filter.add('(name ilike ? or email ilike ?)', '%teacher%');

  assert.equal(filter.where, 'WHERE (name ilike $1 or email ilike $1)');
  assert.deepEqual(filter.params, ['%teacher%']);
});

test('binds multiple values to placeholders from left to right', () => {
  const filter = new SqlFilter();
  filter.add('school_id = ? and teacher_id = ?', 'school-1', 'teacher-1');

  assert.equal(filter.where, 'WHERE school_id = $1 and teacher_id = $2');
  assert.deepEqual(filter.params, ['school-1', 'teacher-1']);
});

test('continues placeholder numbering across filter conditions', () => {
  const filter = new SqlFilter();
  filter.add('school_id = ?', 'school-1');
  filter.add('(name ilike ? or email ilike ?)', '%teacher%', '%teacher%');
  filter.add('status = ?', 'active');

  assert.equal(
    filter.where,
    'WHERE school_id = $1 AND (name ilike $2 or email ilike $3) AND status = $4'
  );
  assert.deepEqual(filter.params, ['school-1', '%teacher%', '%teacher%', 'active']);
});

test('rejects a mismatch between multiple values and placeholders', () => {
  const filter = new SqlFilter();
  assert.throws(
    () => filter.add('school_id = ? and teacher_id = ?', 'school-1', 'teacher-1', 'extra'),
    /Expected 2 filter values, received 3/
  );
});
