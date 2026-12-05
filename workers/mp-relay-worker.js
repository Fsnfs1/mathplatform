/**
 * workers/mp-relay-worker.js
 * Optional Cloudflare Worker + Durable Object WebSocket Relay & Matchmaking Fallback
 * Inspired by Tandemonium's 10-second P2P -> WebSocket relay fallback for strict CGNAT networks.
 *
 * Deployment (Cloudflare Workers):
 *   1. Add wrangler.toml with Durable Object binding `PVP_LOBBY` -> class `PvpLobbyDO`.
 *   2. Run `npx wrangler deploy workers/mp-relay-worker.js`.
 *   3. Set `CONFIG.multiplayer.wsRelayUrl = "wss://<your-worker>.workers.dev"` in `core/config.js`.
 */

export class PvpLobbyDO {
  constructor(state) {
    this.state = state;
    this.waiting = new Map(); // gameId -> { ws, codename, clientId, ts }
    this.pairs = new Map();   // ws -> peerWs
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const url = new URL(request.url);
    const gameId = String(url.searchParams.get('gameId') || 'unknown').slice(0, 32);
    const codename = String(url.searchParams.get('codename') || '匿名玩家').slice(0, 32);
    const clientId = String(url.searchParams.get('clientId') || Math.random().toString(36).slice(2, 10));

    const cleanup = () => {
      const waiter = this.waiting.get(gameId);
      if (waiter && waiter.ws === server) {
        this.waiting.delete(gameId);
      }
      const peer = this.pairs.get(server);
      if (peer) {
        this.pairs.delete(server);
        this.pairs.delete(peer);
        try {
          peer.send(JSON.stringify({ type: 'PEER_LEFT' }));
        } catch (_) {}
      }
    };

    server.addEventListener('message', (evt) => {
      let msg = null;
      try {
        msg = JSON.parse(evt.data);
      } catch (_) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'SEEK') {
        const existing = this.waiting.get(gameId);
        if (existing && existing.ws !== server && existing.clientId !== clientId) {
          this.waiting.delete(gameId);
          this.pairs.set(server, existing.ws);
          this.pairs.set(existing.ws, server);
          const matchId = `WS_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          try {
            existing.ws.send(JSON.stringify({
              type: 'MATCHED',
              role: 'host',
              matchId,
              oppCodename: codename,
            }));
            server.send(JSON.stringify({
              type: 'MATCHED',
              role: 'guest',
              matchId,
              oppCodename: existing.codename,
            }));
          } catch (_) {
            cleanup();
          }
        } else {
          this.waiting.set(gameId, { ws: server, codename, clientId, ts: Date.now() });
        }
        return;
      }

      if (msg.type === 'CANCEL') {
        cleanup();
        return;
      }

      const peer = this.pairs.get(server);
      if (peer) {
        try {
          peer.send(evt.data);
        } catch (_) {
          cleanup();
        }
      }
    });

    server.addEventListener('close', cleanup);
    server.addEventListener('error', cleanup);

    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'mathplatform-pvp-relay' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const id = env.PVP_LOBBY.idFromName('global-pvp-lobby');
    const stub = env.PVP_LOBBY.get(id);
    return stub.fetch(request);
  },
};
