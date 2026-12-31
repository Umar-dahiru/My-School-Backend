import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertParentSchoolChatAccess } from '../src/routes/parentSchoolChat.js';

const migration = await readFile(new URL('../sql/migrations/20261230_parent_school_chat_stage4.sql', import.meta.url), 'utf8');
const route = await readFile(new URL('../src/routes/parentSchoolChat.js', import.meta.url), 'utf8');
const worker = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));

test('chat moderation, preferences and read state are tenant-scoped and RLS protected', () => {
  for (const table of ['parent_school_chat_blocks', 'parent_school_chat_reports', 'parent_school_chat_preferences']) {
    assert.match(migration, new RegExp('alter table ' + table + ' force row level security', 'i'));
    assert.match(migration, new RegExp('create policy ' + table + '_tenant_policy', 'i'));
  }
  assert.match(migration, /last_parent_read_at/);
  assert.match(migration, /last_staff_read_at/);
  assert.match(migration, /quiet_hours_enabled/);
});

test('messages cannot be sent while either participant has an active block', () => {
  assert.match(route, /parent_school_chat_blocks where school_id = \$1 and conversation_id = \$2 and active = true/);
  assert.match(route, /Messaging is blocked in this conversation/);
  assert.match(route, /router\.post\('\/schools\/:schoolId\/conversations\/:conversationId\/block'/);
  assert.match(route, /router\.post\('\/schools\/:schoolId\/conversations\/:conversationId\/unblock'/);
});

test('reports are limited to visible conversations and admin review is audited', () => {
  assert.match(route, /router\.post\('\/schools\/:schoolId\/conversations\/:conversationId\/reports'/);
  assert.match(route, /router\.get\('\/schools\/:schoolId\/reports'/);
  assert.match(route, /router\.post\('\/schools\/:schoolId\/reports\/:reportId\/review'/);
  assert.match(route, /req\.user\.role !== 'admin'/);
  assert.match(route, /logActivity\(req\.user, 'Parent-school chat report reviewed'/);
});

test('quiet hours preferences and unread counts are exposed without message deletion routes', () => {
  assert.match(route, /router\.get\('\/schools\/:schoolId\/preferences'/);
  assert.match(route, /router\.put\('\/schools\/:schoolId\/preferences'/);
  assert.match(route, /as "unreadCount"/);
  assert.match(route, /last_parent_read_at/);
  assert.match(route, /last_staff_read_at/);
  assert.match(route, /router\.post\('\/schools\/:schoolId\/conversations\/:conversationId\/read'/);
  assert.doesNotMatch(route, /router\.delete\(/i);
});

test('unauthorised platform callers are rejected before report and preference body validation', () => {
  const reportStart = route.indexOf("router.post('/schools/:schoolId/conversations/:conversationId/reports'");
  const reportEnd = route.indexOf("router.get('/schools/:schoolId/reports'", reportStart);
  const reportRoute = route.slice(reportStart, reportEnd);
  assert.ok(reportRoute.indexOf('withSchoolAccess') < reportRoute.indexOf('reportSchema.parse'));
  const preferencesStart = route.indexOf("router.put('/schools/:schoolId/preferences'");
  const preferencesEnd = route.indexOf("router.post('/schools/:schoolId/conversations/:conversationId/realtime-token'", preferencesStart);
  const preferencesRoute = route.slice(preferencesStart, preferencesEnd);
  assert.ok(preferencesRoute.indexOf('withSchoolAccess') < preferencesRoute.indexOf('preferencesSchema.parse'));
});

test('daily retention runs through a restricted cleanup function, not direct DELETE grants', () => {
  assert.match(migration, /security definer/i);
  assert.match(migration, /where expires_at <= now\(\)/i);
  assert.match(migration, /grant execute on function cleanup_parent_school_chat_expired\(\) to nextech_worker/i);
  assert.doesNotMatch(migration, /grant\s+[^;]*delete/i);
  assert.match(worker, /cleanup_parent_school_chat_expired\(\)/);
  assert.deepEqual(config.triggers.crons, ['0 3 * * *']);
});


test('Worker has no direct DELETE privilege on any parent-school chat table', async () => {
  const privilegeMigration = await readFile(new URL('../sql/migrations/20261231_parent_school_chat_revoke_worker_delete.sql', import.meta.url), 'utf8');
  for (const table of ['parent_school_chat_conversations', 'parent_school_chat_messages', 'parent_school_chat_blocks', 'parent_school_chat_reports', 'parent_school_chat_preferences']) {
    assert.match(privilegeMigration, new RegExp('revoke delete on[\\s\\S]*' + table, 'i'));
  }
  assert.match(privilegeMigration, /from nextech_worker/i);
});


test('chat reads and writes return HTTP 402 in read-only with role-safe messages', () => {
  const access = { state: 'read_only', tierLevel: 2, writeAllowed: false };
  assert.throws(
    () => assertParentSchoolChatAccess(access, { isParent: true, role: 'parent' }),
    (error) => error.status === 402 && error.publicCode === 'SUBSCRIPTION_FEATURE_PAUSED' && error.message === 'This feature is paused. Contact the school.'
  );
  assert.throws(
    () => assertParentSchoolChatAccess(access, { role: 'teacher' }, { write: true }),
    (error) => error.status === 402 && error.publicCode === 'SUBSCRIPTION_FEATURE_PAUSED'
      && /ask your school admin/i.test(error.message) && !/₦|N\\d/.test(error.message)
  );
  assert.throws(
    () => assertParentSchoolChatAccess(access, { role: 'admin' }, { write: true }),
    (error) => error.status === 402 && error.publicCode === 'SUBSCRIPTION_FEATURE_PAUSED'
  );
});

test('full-access grace keeps parent-school chat available', () => {
  const access = { state: 'grace', tierLevel: 2, writeAllowed: true };
  assert.equal(assertParentSchoolChatAccess(access, { role: 'teacher' }, { write: true }), access);
});
