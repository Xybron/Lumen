import { WebSocket } from 'ws';
import { z } from 'zod';
import type { RelayHandle } from './ws.js';

// Optional outbound bridge from the local station to a thin, always-on VPS, so
// remote clients (off-LAN phones/laptops) can reach the station without NAT/port
// config. The station stays AUTHORITATIVE and fully functional whether or not
// the VPS is reachable — this is best-effort and degrades to local-only. Auth
// and playback NEVER depend on it (offline-tolerance invariant).
//
// Config (all optional; absence = disabled, the default):
//   LUMEN_VPS_URL     wss:// URL of the VPS relay endpoint for this station
//                     (ws:// only for a relay on this computer)
//   LUMEN_STATION_ID  identifier the VPS uses to route this station's room
//   LUMEN_VPS_TOKEN   shared secret presented to the VPS on connect
//
// Contract: the VPS forwards remote-client control-plane frames to the station
// over this socket, and the station mirrors its local control plane outward. The
// VPS MUST NOT echo a station's own frames back to it (loop avoidance).

const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 20000];
const HEARTBEAT_MS = 20_000;

/** The shared token must never cross a network in clear text. */
export function vpsUrlAllowed(value: string) {
  let url: URL; try { url = new URL(value); } catch { return false; }
  return url.protocol === 'wss:' || url.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

// injectRemote skips the relay's sign-in, role and ownership checks, so remote clients
// may only send what drives one ordinary channel. Everything else (Program, presence,
// worship, timers, agents, library notices) comes from this station alone.
// "__global__" is the relay's own topic: it would reach every output.
const channel = z.string().min(1).max(100).refine(value => value !== '__global__');
const milliseconds = z.number().finite();
const RemoteFrame = z.discriminatedUnion('t', [
  // Server-written cues stay local, as they do for browser sockets.
  z.object({ t: z.literal('state'), channel, payload: z.record(z.unknown()).refine(value => !('cue' in value)) }),
  z.object({ t: z.literal('tick'), channel, elapsedMs: milliseconds, remainingMs: milliseconds }),
  z.object({ t: z.literal('cmd'), channel, cmd: z.enum(['next', 'prev', 'pause', 'play', 'jump', 'blank', 'mode']), index: z.number().int().min(0).optional() }),
]);
/** A remote frame that may enter the local relay, or null. */
export function acceptRemoteFrame(relay: Pick<RelayHandle, 'getChannelSnapshot'>, raw: string) {
  let value: unknown; try { value = JSON.parse(raw); } catch { return null; }
  const frame = RemoteFrame.safeParse(value);
  if (!frame.success) return null;
  if (frame.data.t === 'state' && frame.data.payload.channelId !== frame.data.channel) return null;
  // The station itself drives this channel (Scripture, Lyrics or Notes put its cue there).
  const current = relay.getChannelSnapshot?.(frame.data.channel);
  return current && 'cue' in current ? null : frame.data;
}

/** Returns a function that disconnects for good. */
export function startVpsBridge(relay: RelayHandle): () => void {
  const url = process.env.LUMEN_VPS_URL;
  if (!url) {
    console.log('[lumen] VPS bridge: disabled (local-only)');
    return () => {};
  }
  if (!vpsUrlAllowed(url)) {
    console.warn('[lumen] VPS bridge: off. LUMEN_VPS_URL must start with wss:// so the shared token stays private. This station keeps working locally.');
    return () => {};
  }
  const stationId = process.env.LUMEN_STATION_ID ?? 'station';
  const token = process.env.LUMEN_VPS_TOKEN;
  console.log(`[lumen] VPS bridge: enabled → ${new URL(url).host} (station ${stationId})`);

  let attempt = 0;
  let stopped = false;
  let current: WebSocket | null = null;
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleReconnect() {
    if (reconnectTimer || stopped) return;
    const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function teardown() {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  }

  function connect() {
    let ws: WebSocket;
    try {
      const headers: Record<string, string> = { 'x-lumen-station': stationId };
      if (token) headers['x-lumen-token'] = token;
      ws = new WebSocket(url as string, { headers, maxPayload: 256 * 1024 });
      current = ws;
    } catch {
      scheduleReconnect();
      return;
    }

    ws.on('open', () => {
      attempt = 0;
      console.log('[lumen] VPS bridge: connected');
      // Mirror local control-plane messages out to the VPS.
      unsubscribe = relay.onLocalMessage((msg) => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify(msg));
          } catch {
            /* dropped frame; reconnect logic will recover */
          }
        }
      });
      heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.ping();
          } catch {
            /* ignore */
          }
        }
      }, HEARTBEAT_MS);
    });

    // Inbound remote frame → inject into the local relay.
    ws.on('message', (raw) => {
      const frame = acceptRemoteFrame(relay, raw.toString());
      if (frame) relay.injectRemote(frame);
    });

    ws.on('close', () => {
      teardown();
      scheduleReconnect();
    });
    ws.on('error', () => {
      /* 'close' always follows; let it drive reconnect */
    });
  }

  connect();
  return () => {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    teardown();
    current?.terminate();
  };
}
