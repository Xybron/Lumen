import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import { grantsFor, userFromCookieHeader, userCan, type SessionUser } from './auth.js';
import { loadOwners, saveOwner } from './presence.js';

// Stateless relay + presence hub. Messages route by TOPIC (a message's `channel`,
// or "__global__" for music/content-updated/config/presence and channel-less
// frames). Clients declare interest with subscribe/unsubscribe; a client that
// never subscribes is treated as legacy and receives everything.
//
// Sockets are AUTHENTICATED from their upgrade request's cookie (the httpOnly
// session rides along automatically — JS never reads it). Authed users appear in
// presence; they can claim/takeover channels (soft ownership, persisted to
// SQLite for crash recovery). Live outputs connect unauthenticated and simply
// don't appear in presence.

type Json = Record<string, unknown>;

const HEARTBEAT_MS = 20_000;
// Generous for a real cue, far below what could exhaust the station's memory.
const MAX_FRAME_BYTES = 4 * 1024 * 1024, MAX_ANONYMOUS_FRAME_BYTES = 128 * 1024;
const ANONYMOUS_WINDOW_MS = 10_000, ANONYMOUS_MAX_FRAMES = 400;
// A screen that stops reading must not make the station hold everything it missed.
const MAX_BUFFERED_BYTES = 16 * 1024 * 1024;
const MAX_TOPICS = 2_000, MAX_TOPIC_LENGTH = 300;
const GLOBAL = '__global__';
const GLOBAL_TYPES = new Set([
  'music',
  'content-updated',
  'library-updated',
  'data-cleared',
  'config',
  'presence',
  'media-added',
  'program',
  'mediastatus',
  'agents',
  // WebRTC source discovery is operator-wide; the per-peer offer/answer/ice
  // frames stay topic-scoped (webrtc:<publisherId>).
  'rtc-announce',
  'rtc-bye',
]);
// Inbound frames that DRIVE a channel — gated by the socket's authenticated user
// + per-channel role. claim/takeover are gated separately (they already require
// an authed user). Live outputs (unauth sockets) can never author.
const AUTHORING_TYPES = new Set(['state', 'tick', 'cmd']);
// Everything a browser may send. Signed-out screens only watch: they say which
// channel they show and answer a camera's WebRTC offer. All other frames
// (presence, agents, mediastatus, media-added, library-updated, timer-state…)
// are the station's own and are ignored when a client sends them.
const ANONYMOUS_TYPES = new Set(['subscribe', 'unsubscribe', 'hello', 'rtc-announce', 'rtc-bye', 'rtc-want', 'rtc-offer', 'rtc-answer', 'rtc-ice']);
const SIGNED_IN_TYPES = new Set(['state', 'tick', 'cmd', 'claim', 'takeover', 'program', 'music', 'content-updated']);

interface SocketMeta {
  topics: Set<string>;
  explicitSubs: boolean;
  alive: boolean;
  output: boolean;
  /** A window for controlling Lumen, which shows a sign-in form while it has no user. */
  operator: boolean;
  user: SessionUser | null;
}

function topicOf(msg: Json): string {
  if (typeof msg.t === 'string' && GLOBAL_TYPES.has(msg.t)) return GLOBAL;
  return typeof msg.channel === 'string' && msg.channel ? msg.channel : GLOBAL;
}

function resolveUser(request: IncomingMessage, recordActivity = true): SessionUser | null {
  try {
    return userFromCookieHeader(request.headers.cookie, recordActivity);
  } catch {
    return null;
  }
}

// Whether a socket may author (drive playback for) a given channel. Role is the
// HARD boundary; presence ownership is a separate, softer/cooperative layer.
function canAuthor(m: SocketMeta, channel: string): boolean {
  return m.user ? userCan(m.user, channel, 'author') : false;
}

// Station-wide frames come only from people who can change something: the
// Program bus from an all-channel author, the others from any author.
function canAnnounce(user: SessionUser, type: string): boolean {
  return userCan(user, '*', 'author') || type !== 'program' && grantsFor(user).some(grant => grant.role === 'author' || grant.role === 'owner');
}

// Uses noServer so multiple WebSocketServers (e.g. /ws + /agent) can share one
// HTTP server without colliding on the 'upgrade' event — server.ts routes
// upgrades to the right wss by path.
export function attachWebSocket(canProduce: () => boolean = () => true) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const meta = new WeakMap<WebSocket, SocketMeta>();

  // Replay caches.
  const stateByTopic = new Map<string, Json>();
  const authoritative = new Set<string>();
  let lastMusic: Json | undefined;
  let lastContentUpdated: Json | undefined;
  let lastProgram: Json | undefined; // Program/Preview bus state for late joiners
  let lastAgents: Json | undefined; // capture-agent roster for late joiners
  let lastMediaStatus: Json | undefined; // stream engine status for late joiners

  // In-memory ownership, rehydrated from SQLite so it survives restarts.
  let owners: Record<string, string> = {};
  try {
    owners = loadOwners();
  } catch {
    owners = {};
  }

  // ── Optional VPS bridge hook (Step 7) ──────────────────────────────────────
  // When a bridge is attached, local control-plane messages are mirrored out to
  // it and remote messages can be injected in. With no bridge (the default),
  // forwardListeners is empty and this is a pure no-op — the station is wholly
  // local and never depends on a VPS.
  const forwardListeners = new Set<(msg: Json) => void>();
  const FORWARD_TYPES = new Set([
    'state',
    'tick',
    'cmd',
    'music',
    'content-updated',
    'claim',
    'takeover',
    'hello',
    'media-added',
  ]);

  function deliverToLocal(msg: Json, exclude?: WebSocket) {
    const topic = topicOf(msg);
    const payload = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client === exclude) continue;
      if (client.readyState !== WebSocket.OPEN) continue;
      const m = meta.get(client);
      if (!m) continue;
      if (topic !== GLOBAL && m.explicitSubs && !m.topics.has(topic)) continue;
      if (['agents', 'remote-links', 'workflow-state'].includes(String(msg.t)) && !m.user) continue; // Capture agents, phones and workflows are for operators.
      // It reconnects by itself and is sent the current state again.
      if (client.bufferedAmount > MAX_BUFFERED_BYTES) { client.terminate(); continue; }
      client.send(payload);
    }
  }

  function forwardLocal(msg: Json) {
    if (forwardListeners.size === 0) return;
    if (typeof msg.t === 'string' && FORWARD_TYPES.has(msg.t)) {
      for (const cb of forwardListeners) cb(msg);
    }
  }

  // What is live on a channel, whoever put it there: a desktop window, a phone, a timer or
  // the station itself. Heard after the screens have it, and never able to keep it from them.
  const stateListeners = new Set<(channel: string, payload: Json) => void>();
  function announceState(msg: Json) {
    if (typeof msg.channel !== 'string' || !msg.channel || !msg.payload || typeof msg.payload !== 'object') return;
    for (const listener of stateListeners) {
      try { listener(msg.channel, msg.payload as Json); } catch (error) { console.error('[channel state]', (error as Error).message); }
    }
  }

  // VPS → local: deliver an inbound remote message to local clients + cache it.
  function injectRemote(msg: Json): boolean {
    const t = msg.t;
    if (!canProduce() && ['state', 'tick', 'cmd', 'music', 'program', 'mobile-channel-state', 'timer-state', 'workflow-state'].includes(String(t))) return false;
    if (t === 'state') stateByTopic.set(topicOf(msg), msg);
    else if (t === 'music') lastMusic = msg;
    else if (t === 'content-updated') lastContentUpdated = msg;
    else if (t === 'program') lastProgram = msg;
    else if (t === 'agents') lastAgents = msg;
    else if (t === 'mediastatus') lastMediaStatus = msg;
    deliverToLocal(msg);
    if (t === 'state') announceState(msg);
    return true;
  }

  function presencePayload(): Json {
    const byUser = new Map<string, { userId: string; displayName: string; channels: Set<string> }>();
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const m = meta.get(client);
      if (!m || !m.user) continue;
      let entry = byUser.get(m.user.id);
      if (!entry) {
        entry = { userId: m.user.id, displayName: m.user.displayName, channels: new Set() };
        byUser.set(m.user.id, entry);
      }
      for (const t of m.topics) if (t !== GLOBAL) entry.channels.add(t);
    }
    const online = [...byUser.values()].map((u) => ({
      userId: u.userId,
      displayName: u.displayName,
      channels: [...u.channels],
    }));
    return { t: 'presence', online, owners };
  }

  function isOnline(userId: string): boolean {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN && meta.get(client)?.user?.id === userId) return true;
    }
    return false;
  }

  function broadcastPresence() {
    const payload = JSON.stringify(presencePayload());
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  }

  wss.on('connection', (ws, request: IncomingMessage) => {
    const surface = new URL(request.url || '/ws', 'http://localhost').searchParams.get('surface');
    const m: SocketMeta = {
      topics: new Set([GLOBAL]),
      explicitSubs: false,
      alive: true,
      output: surface === 'output',
      operator: surface === 'operator',
      user: resolveUser(request),
    };
    meta.set(ws, m);
    // Before anything else: a socket error without a listener ends the process.
    ws.on('error', () => ws.terminate());
    let frameWindow = Date.now(), frames = 0;

    ws.on('pong', () => {
      m.alive = true;
    });

    // Replay caches, then hand the joiner the current presence snapshot.
    if (lastMusic) sendJson(ws, lastMusic);
    if (lastContentUpdated) sendJson(ws, lastContentUpdated);
    if (lastProgram) sendJson(ws, lastProgram);
    if (lastAgents && m.user) sendJson(ws, lastAgents);
    if (lastMediaStatus) sendJson(ws, lastMediaStatus);
    for (const state of stateByTopic.values()) sendJson(ws, state);
    sendJson(ws, presencePayload());
    if (m.user) broadcastPresence(); // let peers see the new arrival

    ws.on('message', (raw) => {
      // One bad frame must never reach the process: it would end the service.
      try { receive(raw as Buffer); } catch (error) { console.warn('[ws] Ignored a frame:', (error as Error).message); }
    });

    function receive(raw: Buffer) {
      if (!m.user) {
        if (Date.now() - frameWindow > ANONYMOUS_WINDOW_MS) { frameWindow = Date.now(); frames = 0; }
        if (++frames > ANONYMOUS_MAX_FRAMES || raw.length > MAX_ANONYMOUS_FRAME_BYTES) { ws.close(1008, 'Too much data from a signed-out screen'); return; }
      }
      let msg: Json;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      const t = msg.t;
      if (typeof t !== 'string') return;
      if (!canProduce() && ['state', 'tick', 'cmd', 'music', 'program', 'rtc-announce', 'rtc-offer', 'rtc-answer'].includes(String(t))) return;

      if (t === 'ping') {
        // State frames are cached and forwarded synchronously above the next
        // message event. Echoing a bounded nonce provides a same-socket cue
        // barrier before an operator takes its Studio scene.
        sendJson(ws, { t: 'pong', ...(typeof msg.nonce === 'string' && msg.nonce.length <= 128 ? { nonce: msg.nonce } : {}) });
        return;
      }
      if (t === 'auth') return; // cookie-based; the frame is a no-op at the relay
      if (!ANONYMOUS_TYPES.has(t) && !SIGNED_IN_TYPES.has(t)) return;
      // Password changes revoke other local sessions. An open socket must not
      // keep its upgrade-time authority after revocation or account changes.
      if (m.user && SIGNED_IN_TYPES.has(t)) {
        // Revalidate locally without writing last_seen on every cue/timer frame.
        // The connection handshake and normal HTTP requests record activity.
        m.user = resolveUser(request, false);
        if (!m.user) { broadcastPresence(); return; }
      }
      if (!m.user && SIGNED_IN_TYPES.has(t)) return;

      if (t === 'subscribe' || t === 'unsubscribe') {
        const chans = Array.isArray(msg.channels)
          ? (msg.channels as unknown[]).filter((c): c is string => typeof c === 'string')
          : [];
        m.explicitSubs = true;
        if (t === 'subscribe') {
          for (const c of chans) {
            if (m.topics.size >= MAX_TOPICS || c.length > MAX_TOPIC_LENGTH) break;
            m.topics.add(c);
            const cached = stateByTopic.get(c);
            if (cached) sendJson(ws, cached);
          }
        } else {
          for (const c of chans) m.topics.delete(c);
        }
        broadcastPresence(); // viewed-channel set changed
        return;
      }

      // Soft ownership. claim succeeds if the channel is free, self-held, or
      // held by someone who is no longer connected (a persisted owner from an
      // earlier session or account must not lock the station forever);
      // takeover always wins. The relay uses the socket's AUTHED user (not any
      // client-supplied id) as the controller.
      if (t === 'claim' || t === 'takeover') {
        if (m.user && typeof msg.channel === 'string' && canAuthor(m,msg.channel)) {
          const ch = msg.channel;
          const cur = owners[ch];
          if (t === 'takeover' || !cur || cur === m.user.id || !isOnline(cur)) {
            owners[ch] = m.user.id;
            try {
              saveOwner(ch, m.user.id);
            } catch {
              /* persistence is best-effort */
            }
            broadcastPresence();
          }
        }
        return;
      }

      // Authority gate: a socket may only ORIGINATE authoring frames for a
      // channel it has the 'author' role on. Denied frames are silently dropped
      // (the client already self-guards read-only via the playback shim; this is
      // defense-in-depth). Live/unauth sockets still RECEIVE state/tick — only
      // inbound authoring is gated. injectRemote (VPS) bypasses this entirely.
      // Authoring frames require an authed user with the 'author' role on a REAL
      // channel. Channel-less authoring frames are DROPPED — they'd route to the
      // global topic and an applied-everywhere mirror could hijack every output.
      if (AUTHORING_TYPES.has(t)) {
        const ch = typeof msg.channel === 'string' && msg.channel ? msg.channel : null;
        if (!ch || ch === GLOBAL || !canAuthor(m, ch)) return;
        if (authoritative.has(ch) || (t==='state' && msg.payload && typeof msg.payload==='object' && 'cue' in msg.payload)) return;
      }
      if ((t === 'program' || t === 'music' || t === 'content-updated') && !canAnnounce(m.user!, t)) return;
      // A WebRTC peer may only address its own camera's topic.
      if (t.startsWith('rtc-') && !(typeof msg.channel === 'string' && msg.channel.startsWith('webrtc:'))) return;

      if (t === 'state') stateByTopic.set(topicOf(msg), msg);
      else if (t === 'music') lastMusic = msg;
      else if (t === 'content-updated') lastContentUpdated = msg;
      else if (t === 'program') lastProgram = msg;

      deliverToLocal(msg, ws); // local fan-out (by topic)
      forwardLocal(msg); // mirror to the VPS bridge if one is attached
      if (t === 'state') announceState(msg);
    }

    const interval = setInterval(() => {
      if (!m.alive) {
        ws.terminate();
        return;
      }
      m.alive = false;
      // Signing out elsewhere also ends what only operators receive here.
      if (m.user) try { m.user = userFromCookieHeader(request.headers.cookie, false); if (!m.user) broadcastPresence(); } catch { /* Keep it while the database is busy. */ }
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }, HEARTBEAT_MS);

    ws.on('close', () => {
      clearInterval(interval);
      if (m.user) broadcastPresence(); // reflect the departure
    });
    ws.on('error', () => clearInterval(interval));
  });

  // Handle for the optional VPS bridge to integrate at the relay boundary.
  const handle: RelayHandle = {
    wss,
    hasOutputs: () => [...wss.clients].some(client => client.readyState === WebSocket.OPEN && (meta.get(client)?.output || !meta.get(client)?.user && !meta.get(client)?.operator)),
    injectRemote,
    getChannelSnapshot(channel) { const message = stateByTopic.get(channel); return message?.payload && typeof message.payload === 'object' ? structuredClone(message.payload as Json) : null; },
    publishListeningChannel(channel,payload) { const msg={t:'state',channel,payload};injectRemote(msg);forwardLocal(msg); },
    setAuthoritativeChannel(channel,payload) { authoritative.add(channel); const msg={t:'state',channel,payload}; injectRemote(msg); forwardLocal(msg); },
    onLocalMessage(cb) {
      forwardListeners.add(cb);
      return () => forwardListeners.delete(cb);
    },
    onChannelState(cb) {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
  };
  return handle;
}

// What attachWebSocket exposes so a VPS bridge can mirror the control plane.
export interface RelayHandle {
  wss: WebSocketServer;
  hasOutputs?: () => boolean;
  publishListeningChannel?(channel: string, payload: Record<string, unknown>): void;
  setAuthoritativeChannel(channel: string, payload: Record<string, unknown>): void;
  /** False when nothing was sent, because this station may not go live now. */
  injectRemote(msg: Record<string, unknown>): boolean;
  getChannelSnapshot?(channel: string): Record<string, unknown> | null;
  onLocalMessage(cb: (msg: Record<string, unknown>) => void): () => void;
  onChannelState?(cb: (channel: string, payload: Record<string, unknown>) => void): () => void;
}

function sendJson(ws: WebSocket, msg: Json) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(msg));
}
