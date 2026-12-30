import { DurableObject } from 'cloudflare:workers';

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function verifyConnectionToken(token, secret) {
  if (!token || typeof secret !== 'string' || !secret) return null;
  const [encodedPayload, encodedSignature, extra] = token.split('.');
  if (!encodedPayload || !encodedSignature || extra) return null;
  let payload;
  let signature;
  try {
    payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(encodedPayload)));
    signature = decodeBase64Url(encodedSignature);
  } catch {
    return null;
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(encodedPayload));
  if (!valid || !payload?.schoolId || !payload?.conversationId || !payload?.actorId
    || !['parent', 'staff'].includes(payload.actorKind) || Number(payload.expiresAt) <= Date.now()) return null;
  return payload;
}

/**
 * School-scoped WebSocket relay. Neon remains the source of truth: the API
 * persists each message before calling /broadcast on this Durable Object.
 * One named object per school; conversation IDs are WebSocket tags.
 */
export class ChatRelayProbe extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      let input;
      try { input = await request.json(); } catch { return Response.json({ error: 'Invalid broadcast payload.' }, { status: 400 }); }
      if (!input?.conversationId || !input?.message?.id) {
        return Response.json({ error: 'Conversation and persisted message are required.' }, { status: 400 });
      }
      let delivered = 0;
      for (const socket of this.ctx.getWebSockets(String(input.conversationId))) {
        const attachment = socket.deserializeAttachment();
        if (!attachment || attachment.expiresAt <= Date.now()) {
          try { socket.close(4001, 'Reconnect to refresh access.'); } catch {}
          continue;
        }
        try {
          socket.send(JSON.stringify({ type: 'message', conversationId: input.conversationId, message: input.message }));
          delivered += 1;
        } catch {}
      }
      return Response.json({ delivered });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const payload = await verifyConnectionToken(url.searchParams.get('token'), this.env.JWT_SECRET);
    if (!payload) return new Response('Invalid or expired chat connection token.', { status: 401 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [String(payload.conversationId)]);
    server.serializeAttachment({
      schoolId: payload.schoolId,
      conversationId: payload.conversationId,
      actorId: payload.actorId,
      actorKind: payload.actorKind,
      expiresAt: Number(payload.expiresAt),
    });
    server.send(JSON.stringify({
      type: 'ready',
      conversationId: payload.conversationId,
      expiresAt: payload.expiresAt,
    }));
    await this.scheduleExpiryAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  async scheduleExpiryAlarm() {
    const expiries = this.ctx.getWebSockets()
      .map(socket => socket.deserializeAttachment()?.expiresAt)
      .filter(value => Number.isFinite(value) && value > Date.now());
    if (expiries.length) await this.ctx.storage.setAlarm(Math.min(...expiries));
  }

  async alarm() {
    let nextExpiry = Infinity;
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment();
      if (!attachment || attachment.expiresAt <= Date.now()) {
        try { socket.close(4001, 'Chat access expired. Reconnect to refresh access.'); } catch {}
      } else {
        nextExpiry = Math.min(nextExpiry, attachment.expiresAt);
      }
    }
    if (Number.isFinite(nextExpiry)) await this.ctx.storage.setAlarm(nextExpiry);
  }

  webSocketMessage(webSocket, message) {
    const attachment = webSocket.deserializeAttachment();
    if (!attachment || attachment.expiresAt <= Date.now()) {
      try { webSocket.close(4001, 'Chat access expired. Reconnect to refresh access.'); } catch {}
      return;
    }
    let payload;
    try { payload = JSON.parse(String(message)); } catch { return; }
    if (payload?.type === 'ping') {
      webSocket.send(JSON.stringify({ type: 'pong', at: Date.now() }));
    }
  }
}
