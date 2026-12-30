import { DurableObject } from 'cloudflare:workers';

/**
 * Temporary capability probe only. This is not the Nextech chat relay.
 * It verifies SQLite storage and the WebSocket Hibernation API on the
 * existing Worker Free plan. Remove the binding/class after the probe.
 */
export class ChatRelayProbe extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS probe_events (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, created_at TEXT NOT NULL)'
    );
  }

  record(kind) {
    this.sql.exec(
      'INSERT INTO probe_events (kind, created_at) VALUES (?, ?)',
      kind,
      new Date().toISOString()
    );
    const row = this.sql.exec('SELECT COUNT(*) AS total FROM probe_events').toArray()[0];
    return Number(row?.total || 0);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/_probe' || request.method !== 'POST') {
      return new Response('Not found', { status: 404 });
    }

    const previous = this.sql.exec('SELECT COUNT(*) AS total FROM probe_events').toArray()[0];
    if (Number(previous?.total || 0) > 0) {
      return Response.json({ ok: false, reason: 'probe-already-used' }, { status: 409 });
    }

    const pair = new WebSocketPair();
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ purpose: 'free-plan-capability-probe', openedAt: Date.now() });

    const acceptedSockets = this.ctx.getWebSockets().length;
    const eventCount = this.record('sqlite-write-read');
    server.close(1000, 'probe complete');

    return Response.json({
      ok: true,
      sqliteReady: true,
      hibernationApiReady: acceptedSockets > 0,
      acceptedSockets,
      eventCount,
      paidPlanRequired: false,
    });
  }

  webSocketMessage(webSocket, message) {
    let parsed;
    try {
      parsed = JSON.parse(String(message));
    } catch {
      return;
    }
    if (parsed?.type !== 'ping') return;
    const eventCount = this.record('websocket-message');
    webSocket.send(JSON.stringify({ type: 'pong', eventCount }));
  }
}
