import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/durableObjects/ChatRelayProbe.js', import.meta.url), 'utf8');
const worker = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
const route = await readFile(new URL('../src/routes/parentSchoolChat.js', import.meta.url), 'utf8');
const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));

test('school chat relay validates short-lived signed tokens and tags sockets by conversation', () => {
  assert.match(source, /crypto\.subtle\.verify/);
  assert.match(source, /expiresAt <= Date\.now\(\)/);
  assert.match(source, /acceptWebSocket\(server, \[String\(payload\.conversationId\)\]\)/);
  assert.match(source, /serializeAttachment/);
  assert.match(source, /scheduleExpiryAlarm/);
  assert.match(source, /webSocketMessage/);
});

test('relay broadcasts only persisted messages to the matching conversation sockets', () => {
  assert.match(source, /url\.pathname === '\/broadcast'/);
  assert.match(source, /getWebSockets\(String\(input\.conversationId\)\)/);
  assert.match(source, /type: 'message'/);
  assert.match(route, /await queryOne\([\s\S]*?insert into parent_school_chat_messages/);
  assert.match(route, /stub\.fetch\('https:\/\/parent-school-chat-relay\/broadcast'/);
  assert.ok(route.indexOf('insert into parent_school_chat_messages') < route.indexOf("parent-school-chat-relay/broadcast"));
});

test('Worker routes only the authenticated chat WebSocket path to the school-named Durable Object', () => {
  assert.match(worker, /requestUrl\.pathname === '\/api\/parent-school-chat\/realtime'/);
  assert.match(worker, /relay\.idFromName\(String\(schoolId\)\)/);
  assert.equal(config.durable_objects.bindings[0].name, 'PARENT_SCHOOL_CHAT_RELAY');
  assert.equal(config.durable_objects.bindings[0].class_name, 'ChatRelayProbe');
});

test('reconnect catch-up fetches messages after the last persisted message ID', () => {
  assert.match(route, /req\.query\.afterId/);
  assert.match(route, /\(created_at, id\) > \(\$3::timestamptz, \$4::uuid\)/);
  assert.match(route, /order by created_at desc, id desc\s+limit 100/);
  assert.match(route, /order by "CreatedAt" asc, id asc/i);
});

test('realtime token issuance rechecks the conversation under school entitlement and identity access', () => {
  assert.match(route, /realtime-token/);
  assert.match(route, /await withSchoolAccess\(req, schoolId, async \(\) => \{/);
  assert.match(route, /await loadVisibleConversation\(req, schoolId, conversationId\)/);
  assert.match(route, /expiresAt = Date\.now\(\) \+ 120000/);
});
