import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Durable Object probe is SQLite-backed and uses the WebSocket Hibernation API', async () => {
  const source = await readFile(new URL('../src/durableObjects/ChatRelayProbe.js', import.meta.url), 'utf8');
  const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.match(source, /ctx\.storage\.sql/);
  assert.match(source, /acceptWebSocket/);
  assert.match(source, /status: 101, webSocket: client/);
  assert.match(source, /getWebSockets/);
  assert.match(source, /webSocketMessage/);
  assert.equal(config.durable_objects.bindings[0].class_name, 'ChatRelayProbe');
  assert.deepEqual(config.migrations[0].new_sqlite_classes, ['ChatRelayProbe']);
});

test('probe endpoint is secret-gated and is not the chat API', async () => {
  const worker = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
  assert.match(worker, /CHAT_RELAY_PROBE_PATH/);
  assert.match(worker, /requestUrl\.pathname !== allowedPath/);
  assert.match(worker, /return stub\.fetch\(request\)/);
  assert.match(worker, /CHAT_RELAY_PROBE_PATH && requestUrl\.pathname === bindings\.CHAT_RELAY_PROBE_PATH/);
});
