import { ref, readonly } from 'vue';
import type { BroadcastMsg } from '@/types';

export type ConnectionState = 'connecting' | 'online' | 'offline';

const RECONNECT_DELAYS_MS = [500, 1000, 2000, 5000, 10000];
const HEARTBEAT_MS = 20_000;
const HEARTBEAT_TIMEOUT_MS = 25_000;

const status = ref<ConnectionState>('connecting');
const subscribers = new Set<(msg: BroadcastMsg) => void>();

let socket: WebSocket | null = null;
let reconnectAttempt = 0;
let reconnectTimer: number | null = null;
let pingTimer: number | null = null;
let pongTimer: number | null = null;
let started = false;
let barrierSequence = 0;
const barriers = new Map<string, { socket: WebSocket; timer: number; resolve: () => void; reject: (error: Error) => void }>();
function rejectBarriers(ws: WebSocket) {
  for (const [id, pending] of barriers) {
    if (pending.socket !== ws) continue;
    clearTimeout(pending.timer); barriers.delete(id);
    pending.reject(new Error('The channel connection closed before its slide was ready. Try presenting again.'));
  }
}

// Topics (channel ids) this client wants the relay to forward. Re-sent on every
// (re)connect so scoped subscriptions survive a dropped socket.
const desiredTopics = new Set<string>();

function wsUrl(): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const output = /^\/(live(?:\/|$)|out\/)/.test(location.pathname);
  // Signed out, an operator window has no user, and would pass for a projection.
  const operator = /^\/(?:$|(?:studio|studio\/multiview|workflows|media|settings|team|switch)\/?$|recordings(?:\/|$))/.test(location.pathname);
  return `${proto}//${location.host}/ws${output ? '?surface=output' : operator ? '?surface=operator' : ''}`;
}

function setStatus(next: ConnectionState) {
  if (status.value !== next) status.value = next;
}

function clearTimers() {
  if (pingTimer != null) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (pongTimer != null) {
    clearTimeout(pongTimer);
    pongTimer = null;
  }
}

function scheduleReconnect() {
  if (reconnectTimer != null) return;
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
  reconnectAttempt += 1;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    open();
  }, delay);
}

function probe(ws: WebSocket) {
  if (socket !== ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify({ t: 'ping' }));
  } catch {
    try {
      ws.close();
    } catch {
      /* fall through to onclose */
    }
    return;
  }
  // If we don't see any message (pong or otherwise) within the window,
  // assume the socket is a zombie and force a reconnect. Later pings must
  // not postpone this deadline: they arrive more often than it expires.
  if (pongTimer != null) return;
  pongTimer = window.setTimeout(() => {
    if (socket !== ws) return;
    pongTimer = null;
    try {
      ws.close();
    } catch {
      /* fall through to onclose */
    }
  }, HEARTBEAT_TIMEOUT_MS);
}

function open() {
  if (socket) {
    if (socket.readyState === WebSocket.OPEN) {
      setStatus('online');
      return;
    }
    if (socket.readyState === WebSocket.CONNECTING) return;
  }
  setStatus('connecting');
  let ws: WebSocket;
  try {
    ws = new WebSocket(wsUrl());
  } catch {
    scheduleReconnect();
    return;
  }
  // An online event can replace a socket whose close handshake is still in
  // flight. Retire its timers before the replacement owns the connection.
  clearTimers();
  if (socket) rejectBarriers(socket);
  socket = ws;

  ws.addEventListener('open', () => {
    if (socket !== ws) return;
    reconnectAttempt = 0;
    setStatus('online');

    // Re-declare topic interest to the (possibly fresh) relay.
    if (desiredTopics.size > 0) {
      try {
        ws.send(JSON.stringify({ t: 'subscribe', channels: [...desiredTopics] }));
      } catch {
        /* will re-send on next open */
      }
    }

    pingTimer = window.setInterval(() => probe(ws), HEARTBEAT_MS);
  });

  ws.addEventListener('message', (e) => {
    if (socket !== ws) return;
    setStatus('online');
    // Any inbound traffic resets the liveness timer.
    if (pongTimer != null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }

    let msg: unknown;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (!isObj(msg) || typeof msg.t !== 'string') return;
    if (msg.t === 'pong') {
      if (typeof msg.nonce === 'string') {
        const pending = barriers.get(msg.nonce);
        if (pending?.socket === ws) {
          clearTimeout(pending.timer); barriers.delete(msg.nonce); pending.resolve();
        }
      }
      return;
    }
    for (const fn of subscribers) fn(msg as BroadcastMsg);
  });

  ws.addEventListener('close', () => {
    rejectBarriers(ws);
    if (socket !== ws) return;
    clearTimers();
    socket = null;
    setStatus('offline');
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    // 'error' is always followed by 'close'; let close handle reconnect.
  });
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

export function startWs() {
  if (started) return;
  started = true;

  open();

  window.addEventListener('online', () => {
    // Browser thinks the network is back — abort any backoff and try now.
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnectAttempt = 0;
    open();
  });
  window.addEventListener('offline', () => {
    // navigator.onLine tracks internet access, not localhost or LAN station reachability.
    // Probe an open station socket rather than falsely showing "Waiting for station".
    if (socket?.readyState === WebSocket.OPEN) {
      probe(socket);
      return;
    }
    setStatus('offline');
  });
}

/** Replace the connection after sign-in, sign-out or an account switch. The
 * relay identifies a socket from the cookie on its upgrade request only, so a
 * socket opened at the sign-in screen stays anonymous (and its claims and
 * takeovers are ignored) until it reconnects. */
export function reconnectWs() {
  if (!started) return;
  const old = socket;
  clearTimers();
  if (reconnectTimer != null) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  socket = null;
  if (old) {
    rejectBarriers(old);
    try { old.close(); } catch { /* already closing */ }
  }
  reconnectAttempt = 0;
  open();
}

export function sendWs(msg: BroadcastMsg) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.send(JSON.stringify(msg));
  } catch {
    /* socket closed mid-send; reconnect will handle it */
  }
}

/** Wait for the relay to process earlier frames on this same connection.
 * A nonce prevents an unrelated heartbeat reply from releasing a scene take. */
export function flushWs(timeoutMs = 2500): Promise<void> {
  const ws = socket;
  if (!ws || ws.readyState !== WebSocket.OPEN)
    return Promise.reject(new Error('The channel is disconnected. Reconnect before presenting.'));
  const nonce = `cue-${Date.now()}-${++barrierSequence}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      barriers.delete(nonce);
      reject(new Error('The channel did not confirm the slide in time. Try presenting again.'));
    }, timeoutMs);
    barriers.set(nonce, { socket: ws, timer, resolve, reject });
    try { ws.send(JSON.stringify({ t: 'ping', nonce })); }
    catch {
      clearTimeout(timer); barriers.delete(nonce);
      reject(new Error('The channel disconnected before the slide was ready. Try presenting again.'));
    }
  });
}

export function subscribeWs(fn: (msg: BroadcastMsg) => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

// Tell the relay which channel topics this client wants forwarded. Idempotent;
// safe to call before the socket is open (re-sent on connect).
export function subscribeTopics(channels: string[]) {
  const added: string[] = [];
  for (const c of channels) {
    if (!desiredTopics.has(c)) {
      desiredTopics.add(c);
      added.push(c);
    }
  }
  if (added.length && socket?.readyState === WebSocket.OPEN) {
    try {
      socket.send(JSON.stringify({ t: 'subscribe', channels: added }));
    } catch {
      /* re-sent on next open */
    }
  }
}

export function unsubscribeTopics(channels: string[]) {
  const removed: string[] = [];
  for (const c of channels) {
    if (desiredTopics.delete(c)) removed.push(c);
  }
  if (removed.length && socket?.readyState === WebSocket.OPEN) {
    try {
      socket.send(JSON.stringify({ t: 'unsubscribe', channels: removed }));
    } catch {
      /* topic interest already dropped locally */
    }
  }
}

export function useConnection() {
  return readonly(status);
}
