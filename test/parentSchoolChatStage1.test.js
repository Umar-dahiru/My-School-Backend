import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FEATURE_KEYS } from '../src/utils/featureKeys.js';
import { FEATURE_TIER_LEVELS } from '../src/utils/featureAccess.js';

const migration = await readFile(new URL('../sql/migrations/20261230_parent_school_chat_stage1.sql', import.meta.url), 'utf8');
const route = await readFile(new URL('../src/routes/parentSchoolChat.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

test('parent-school chat is a canonical Tier 2 feature', () => {
  assert.equal(FEATURE_KEYS.PARENT_SCHOOL_CHAT, 'parent_school_chat');
  assert.equal(FEATURE_TIER_LEVELS.parent_school_chat, 2);
});

test('chat tables enforce tenant-scoped row security and composite school references', () => {
  assert.match(migration, /foreign key \(school_id, student_id\)\s+references students\(school_id, id\)/i);
  assert.match(migration, /foreign key \(school_id, conversation_id\)\s+references parent_school_chat_conversations\(school_id, id\)/i);
  assert.match(migration, /alter table parent_school_chat_conversations force row level security/i);
  assert.match(migration, /alter table parent_school_chat_messages force row level security/i);
  assert.match(migration, /current_setting\('app\.tenant_id', true\)/i);
  assert.match(migration, /interval '90 days'/i);
  assert.match(migration, /length\(trim\(body\)\) between 1 and 2000/i);
});

test('parent and staff chat access is bounded by approved child links and role-specific recipients', () => {
  assert.match(route, /parent_student_links/);
  assert.match(route, /l\.status = 'approved'/);
  assert.match(route, /recipient_kind = 'office'/);
  assert.match(route, /recipient_kind = 'teacher' and c\.recipient_user_id = \$2/);
  assert.match(route, /school_memberships/);
  assert.match(route, /left join classes c on c\.school_id = st\.school_id and c\.id = st\.class_id/);
  assert.match(route, /Only a parent can start a parent-school conversation/);
  assert.match(route, /runWithTenantContext/);
});

test('chat route is mounted before generic school-membership middleware so parent tokens can be checked safely', () => {
  const chatIndex = app.indexOf("app.use('/api/parent-school-chat'");
  const schoolGateIndex = app.indexOf("app.use('/api', authenticate, requireSchoolMembership");
  assert.ok(chatIndex >= 0);
  assert.ok(schoolGateIndex > chatIndex);
});

test('chat API does not expose message deletion or cross-school admin conversation access', () => {
  assert.doesNotMatch(route, /router\.delete\(/i);
  assert.doesNotMatch(migration, /grant\s+[^;]*delete/i);
  assert.match(route, /if \(user\.role === 'admin'\)[\s\S]*?recipient_kind = 'office'/);
});

test('realtime token route rechecks school access and the exact conversation before issuing a short-lived token', () => {
  assert.match(route, /realtime-token/);
  assert.match(route, /expiresAt = Date\.now\(\) \+ 120000/);
  assert.match(route, /createHmac\('sha256'/);
  assert.match(route, /currentWorkerBindings\(\)\?\.PARENT_SCHOOL_CHAT_RELAY/);
});

test('messages are persisted before the best-effort Durable Object broadcast', () => {
  const insertIndex = route.indexOf('insert into parent_school_chat_messages');
  const broadcastIndex = route.indexOf("parent-school-chat-relay/broadcast");
  assert.ok(insertIndex >= 0 && broadcastIndex > insertIndex);
  assert.match(route, /The Neon message is already persisted; polling remains the delivery fallback/);
});
