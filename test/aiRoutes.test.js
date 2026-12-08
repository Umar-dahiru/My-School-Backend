import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAiRouter } from '../src/routes/ai.js';
import { errorHandler } from '../src/middleware/errors.js';

const SCHOOL_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const STUDENT_ID = '33333333-3333-4333-8333-333333333333';
const CLASS_ID = '44444444-4444-4444-8444-444444444444';
const DRAFT_ID = '55555555-5555-4555-8555-555555555555';
const USAGE_ID = '66666666-6666-4666-8666-666666666666';

async function withServer(t, router, role = 'teacher') {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID, role, schoolId: SCHOOL_ID };
    next();
  });
  app.use('/api/ai', router);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return `http://127.0.0.1:${server.address().port}/api/ai`;
}

test('AI draft endpoint requires school opt-in and sends only de-identified academic context', async (t) => {
  let schoolEnabled = false;
  let providerCalls = 0;
  let capturedPrompt = '';
  const draft = {
    id: DRAFT_ID,
    studentId: STUDENT_ID,
    classId: CLASS_ID,
    academicYear: '2026/2027',
    term: 'First Term',
    commentType: 'overall',
    draftText: 'A constructive teacher-reviewed draft.',
    status: 'draft',
    promptVersion: 'report-comment-v1',
  };

  const queryOne = async (sql) => {
    if (sql.includes('from ai_feature_settings')) {
      return schoolEnabled
        ? { enabled: true, policyVersion: 'gemini-free-tier-data-use-v1', optedInAt: new Date() }
        : { enabled: false, policyVersion: '', optedInAt: null };
    }
    if (sql.includes('from classes')) return { id: CLASS_ID, name: 'Primary 4', level: 'Primary' };
    if (sql.includes('from students s')) return { id: STUDENT_ID };
    if (sql.includes('require_approval')) return { required: false };
    if (sql.includes('insert into ai_comment_drafts')) return draft;
    throw new Error(`Unexpected queryOne: ${sql}`);
  };

  const query = async (sql) => {
    if (sql.includes('from assessments a')) {
      return { rows: [
        { subject: 'Mathematics', average: 85, count: 1 },
        { subject: 'English', average: 65, count: 1 },
      ] };
    }
    if (sql.includes('update ai_usage_events')) return { rows: [], rowCount: 1 };
    throw new Error(`Unexpected query: ${sql}`);
  };

  const transaction = async (callback) => callback({
    query: async (sql) => {
      if (sql.includes('select enabled, policy_version as')) return { rows: [{ enabled: schoolEnabled, policyVersion: 'gemini-free-tier-data-use-v1' }] };
      if (sql.includes('select count(*)')) return { rows: [{ count: 0 }] };
      if (sql.includes('set_config(\'app.ai_quota_context\'')) return { rows: [] };
      if (sql.includes('delete from ai_platform_quota_buckets')) return { rows: [], rowCount: 0 };
      if (sql.includes('savepoint') || sql.includes('release savepoint')) return { rows: [] };
      if (sql.includes('insert into ai_platform_quota_buckets')) return { rows: [{ request_count: 1 }] };
      if (sql.includes('insert into ai_usage_events')) return { rows: [{ id: USAGE_ID }] };
      throw new Error(`Unexpected transaction query: ${sql}`);
    },
  });

  const router = createAiRouter({
    query,
    queryOne,
    transaction,
    currentTenantId: () => SCHOOL_ID,
    requireFeature: () => (_req, _res, next) => next(),
    canViewClass: async () => true,
    aiConfig: { enabled: true, apiKey: 'test-key', monthlyLimit: 5, maxOutputTokens: 400 },
    generateText: async ({ prompt }) => {
      providerCalls += 1;
      capturedPrompt = prompt;
      return {
        text: 'A constructive teacher-reviewed draft.',
        usage: { promptTokenCount: 20, candidatesTokenCount: 10 },
      };
    },
  });
  const baseUrl = await withServer(t, router);

  const requestBody = {
    studentId: STUDENT_ID,
    classId: CLASS_ID,
    academicYear: '2026/2027',
    term: 'First Term',
  };

  const denied = await fetch(`${baseUrl}/report-comments/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  assert.equal(denied.status, 403);
  assert.equal(providerCalls, 0);

  schoolEnabled = true;
  const accepted = await fetch(`${baseUrl}/report-comments/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  assert.equal(accepted.status, 201);
  const result = await accepted.json();
  assert.equal(result.status, 'draft');
  assert.equal(result.draftText, 'A constructive teacher-reviewed draft.');
  assert.equal(providerCalls, 1);
  assert.match(capturedPrompt, /Mathematics/);
  assert.match(capturedPrompt, /weighted average/);
  assert.doesNotMatch(capturedPrompt, new RegExp(STUDENT_ID));
  assert.doesNotMatch(capturedPrompt, /admission number|guardian phone|full name/i);
});

test('AI draft endpoint rejects unrecognized client-supplied student fields', async (t) => {
  let providerCalls = 0;
  const router = createAiRouter({
    currentTenantId: () => SCHOOL_ID,
    requireFeature: () => (_req, _res, next) => next(),
    aiConfig: { enabled: true, apiKey: 'test-key', monthlyLimit: 5, maxOutputTokens: 400 },
    generateText: async () => {
      providerCalls += 1;
      return { text: 'Should not be reached.' };
    },
  });
  const baseUrl = await withServer(t, router);
  const response = await fetch(`${baseUrl}/report-comments/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      studentId: STUDENT_ID,
      classId: CLASS_ID,
      academicYear: '2026/2027',
      term: 'First Term',
      fullName: 'Do not send this',
    }),
  });
  assert.equal(response.status, 400);
  assert.equal(providerCalls, 0);
});


test('teacher approval atomically publishes the final comment to the report-card head-teacher field', async (t) => {
  const statements = [];
  const existing = {
    id: DRAFT_ID,
    studentId: STUDENT_ID,
    classId: CLASS_ID,
    academicYear: '2026/2027',
    term: 'First Term',
    createdBy: USER_ID,
    draftText: 'Original AI draft.',
    status: 'draft',
  };

  const router = createAiRouter({
    queryOne: async (sql) => {
      if (sql.includes('from ai_comment_drafts')) return existing;
      throw new Error(`Unexpected queryOne: ${sql}`);
    },
    currentTenantId: () => SCHOOL_ID,
    requireFeature: () => (_req, _res, next) => next(),
    canViewClass: async () => true,
    transaction: async (callback) => callback({
      query: async (sql, params) => {
        statements.push({ sql, params });
        if (sql.includes('for update')) {
          return { rows: [{
            id: DRAFT_ID,
            status: 'draft',
            student_id: STUDENT_ID,
            class_id: CLASS_ID,
            academic_year: '2026/2027',
            term: 'First Term',
          }] };
        }
        if (sql.includes('insert into ai_comment_approvals')) {
          return { rows: [{
            id: '77777777-7777-4777-8777-777777777777',
            finalText: 'Teacher-approved final wording.',
            approvedBy: USER_ID,
            edited: true,
          }] };
        }
        return { rows: [], rowCount: 1 };
      },
    }),
  });
  const baseUrl = await withServer(t, router);
  const response = await fetch(`${baseUrl}/report-comments/${DRAFT_ID}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ finalText: 'Teacher-approved final wording.' }),
  });

  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.status, 'approved');
  assert.equal(result.reportCardUpdated, true);
  const writeThrough = statements.find((item) => item.sql.includes('insert into report_head_teacher_comments'));
  assert.ok(writeThrough);
  assert.deepEqual(writeThrough.params, [
    SCHOOL_ID, STUDENT_ID, CLASS_ID, '2026/2027', 'First Term',
    'Teacher-approved final wording.', USER_ID,
  ]);
  assert.ok(statements.some((item) => item.sql.includes("set status = 'approved'")));
});



test('shared global Gemini quota blocks requests before provider invocation', async (t) => {
  let providerCalls = 0;
  const queryOne = async (sql) => {
    if (sql.includes('from ai_feature_settings')) {
      return { enabled: true, policyVersion: 'gemini-free-tier-data-use-v1', optedInAt: new Date() };
    }
    if (sql.includes('from classes')) return { id: CLASS_ID, name: 'Primary 4', level: 'Primary' };
    if (sql.includes('from students s')) return { id: STUDENT_ID };
    if (sql.includes('require_approval')) return { required: false };
    throw new Error(`Unexpected queryOne: ${sql}`);
  };
  const query = async (sql) => {
    if (sql.includes('from assessments a')) {
      return { rows: [{ subject: 'Mathematics', average: 75, count: 1 }] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  };
  const transaction = async (callback) => callback({
    query: async (sql) => {
      if (sql.includes('select enabled, policy_version as')) return { rows: [{ enabled: true, policyVersion: 'gemini-free-tier-data-use-v1' }] };
      if (sql.includes('select count(*)')) return { rows: [{ count: 0 }] };
      if (sql.includes('set_config')) return { rows: [] };
      if (sql.includes('delete from ai_platform_quota_buckets')) return { rows: [], rowCount: 0 };
      if (sql.includes('savepoint') || sql.includes('rollback to savepoint')) return { rows: [] };
      if (sql.includes('insert into ai_platform_quota_buckets')) return { rows: [] };
      if (sql.includes('insert into ai_usage_events')) return { rows: [] };
      throw new Error(`Unexpected transaction query: ${sql}`);
    },
  });

  const router = createAiRouter({
    query,
    queryOne,
    transaction,
    currentTenantId: () => SCHOOL_ID,
    requireFeature: () => (_req, _res, next) => next(),
    canViewClass: async () => true,
    aiConfig: {
      enabled: true, apiKey: 'test-key', monthlyLimit: 5,
      globalRequestsPerMinute: 1, globalRequestsPerDay: 10,
    },
    generateText: async () => {
      providerCalls += 1;
      return { text: 'Must not be called.' };
    },
  });
  const baseUrl = await withServer(t, router);
  const response = await fetch(`${baseUrl}/report-comments/draft`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      studentId: STUDENT_ID,
      classId: CLASS_ID,
      academicYear: '2026/2027',
      term: 'First Term',
    }),
  });

  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /shared Gemini Free-tier request limit/i);
  assert.equal(providerCalls, 0);
});
