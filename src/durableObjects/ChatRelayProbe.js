import { DurableObject } from 'cloudflare:workers';

/**
 * Temporary capability probe only. This is not the Nextech chat relay.
 * It verifies SQLite storage and the WebSocket Hibernation API on the
 * existing Worker Free plan. The parent Worker exposes it only on a
 * one-time random dev path, which is removed after the smoke test.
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
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const previous = this.sql.exec('SELECT COUNT(*) AS total FROM probe_events').toArray()[0];
    if (Number(previous?.total || 0) > 0) {
      return new Response('Probe already used', { status: 409 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ purpose: 'free-plan-capability-probe', openedAt: Date.now() });

    return new Response(null, { status: 101, webSocket: client });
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
    webSocket.send(JSON.stringify({
      type: 'pong',
      sqliteReady: true,
      hibernationApiReady: this.ctx.getWebSockets().length > 0,
      eventCount,
      paidPlanRequired: false,
    }));
  }

  webSocketClose(webSocket, code, reason) {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
      webSocket.close(code, reason);
    } else {
      webSocket.close();
    }
  }
}
