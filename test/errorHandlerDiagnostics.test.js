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
  assert.equal(diagnostic.errorClass, 'Error');
  assert.equal('message' in diagnostic, false);
  assert.equal('detail' in diagnostic, false);
  assert.equal('stack' in diagnostic, false);
  assert.equal(JSON.stringify(response).includes('private_column'), false);
  assert.equal(JSON.stringify(response).includes('sensitive database detail'), false);
});


test('500 diagnostics include a bounded JavaScript exception message and stack frames', () => {
  const originalError = console.error;
  const logged = [];
  console.error = entry => logged.push(String(entry));
  const req = { method: 'GET', path: '/api/reports/class/:id/students', get: () => null };
  const res = { status() { return this; }, json(body) { return body; } };
  try {
    errorHandler(new ReferenceError('reportTemplateMap is not defined'), req, res, () => {});
  } finally {
    console.error = originalError;
  }
  const diagnostic = JSON.parse(logged[0]);
  assert.equal(diagnostic.errorClass, 'ReferenceError');
  assert.equal(diagnostic.diagnosticMessage, 'reportTemplateMap is not defined');
  assert.ok(Array.isArray(diagnostic.stackFrames));
});


test('diagnostic messages redact credentials and database connection strings', () => {
  const originalError = console.error;
  const logged = [];
  console.error = entry => logged.push(String(entry));
  const req = { method: 'GET', path: '/api/reports/student/:id/pdf', get: () => null };
  const res = { status() { return this; }, json(body) { return body; } };
  try {
    errorHandler(new Error('request failed for postgres://user:secret@db.example/db Bearer abc123 password=hunter2'), req, res, () => {});
  } finally {
    console.error = originalError;
  }
  const diagnostic = JSON.parse(logged[0]);
  assert.doesNotMatch(diagnostic.diagnosticMessage, /secret|abc123|hunter2|postgres:\/\//i);
});

test('409 duplicate responses do not expose PostgreSQL key values or raw constraint details', () => {
  let response;
  let statusCode;
  const req = { method: 'POST', path: '/api/students', get: () => null };
  const res = {
    status(code) { statusCode = code; return this; },
    json(body) { response = body; return body; },
  };

  errorHandler({
    code: '23505',
    constraint: 'students_admission_no_key',
    detail: 'Key (admission_no)=(STU-PRIVATE-001) already exists.',
  }, req, res, () => {});

  assert.equal(statusCode, 409);
  assert.deepEqual(response, {
    error: 'That admission number is already used by another student.',
  });
  assert.doesNotMatch(JSON.stringify(response), /STU-PRIVATE-001|admission_no/);
});
