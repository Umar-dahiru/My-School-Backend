import test from 'node:test';
import assert from 'node:assert/strict';
import { errorHandler } from '../src/middleware/errors.js';

test('500 responses hide database internals while logging safe correlation metadata', () => {
  const originalError = console.error;
  const logged = [];
  console.error = (entry) => logged.push(String(entry));
  let response;
  let statusCode;
  const req = {
    method: 'GET',
    path: '/api/dashboard/',
    get(name) { return name === 'cf-ray' ? 'test-ray-id' : null; },
  };
  const res = {
    status(code) { statusCode = code; return this; },
    json(body) { response = body; return body; },
  };

  try {
    errorHandler({
      status: 500,
      code: '42703',
      table: 'school_private_table',
      column: 'private_column',
      message: 'column private_column does not exist',
      detail: 'sensitive database detail',
      stack: 'private stack trace',
    }, req, res, () => {});
  } finally {
    console.error = originalError;
  }

  assert.equal(statusCode, 500);
  assert.deepEqual(response, {
    error: 'Something went wrong on the server.',
    requestId: 'test-ray-id',
    details: undefined,
  });
  assert.equal(logged.length, 1);
  const diagnostic = JSON.parse(logged[0]);
  assert.equal(diagnostic.event, 'api_request_error');
  assert.equal(diagnostic.requestId, 'test-ray-id');
  assert.equal(diagnostic.path, '/api/dashboard/');
  assert.equal(diagnostic.code, '42703');
  assert.equal(diagnostic.table, 'school_private_table');
  assert.equal(diagnostic.column, 'private_column');
  assert.equal(diagnostic.messageCategory, 'database_schema_mismatch');
  assert.equal(diagnostic.errorClass, 'Object');
  assert.equal('message' in diagnostic, false);
  assert.equal('detail' in diagnostic, false);
  assert.equal('stack' in diagnostic, false);
  assert.equal(JSON.stringify(response).includes('private_column'), false);
  assert.equal(JSON.stringify(response).includes('sensitive database detail'), false);
});
