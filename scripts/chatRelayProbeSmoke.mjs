import { readFile } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const path = config.vars?.CHAT_RELAY_PROBE_PATH;
const baseUrl = process.env.CHAT_RELAY_PROBE_BASE_URL;
if (!path || !baseUrl) throw new Error('Missing one-time probe path or Worker URL.');

const socketUrl = baseUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') + path;
const socket = new WebSocket(socketUrl);
const timeout = setTimeout(() => {
  socket.close();
  console.error('Durable Object probe timed out.');
  process.exit(1);
}, 15000);

socket.addEventListener('open', () => {
  socket.send(JSON.stringify({ type: 'ping' }));
});

socket.addEventListener('message', event => {
  try {
    const result = JSON.parse(String(event.data));
    if (result.type !== 'pong' || result.sqliteReady !== true ||
        result.hibernationApiReady !== true || result.eventCount !== 1 ||
        result.paidPlanRequired !== false) {
      throw new Error('Durable Object probe returned an unexpected result.');
    }
    clearTimeout(timeout);
    console.log('Free-plan SQLite Durable Object and WebSocket Hibernation API verified.');
    socket.close(1000, 'probe complete');
    process.exit(0);
  } catch (error) {
    clearTimeout(timeout);
    console.error(error.message);
    socket.close();
    process.exit(1);
  }
});

socket.addEventListener('error', () => {
  clearTimeout(timeout);
  console.error('Durable Object WebSocket probe connection failed.');
  process.exit(1);
});
