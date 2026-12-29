import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { userFromCookieHeader, userCan } from './auth.js';
import { addressGroup } from './login-limits.js';
import { visitorAddress } from './request-guard.js';
import type { ProductionState, StudioStatus } from '../../shared/production.js';
import { PROGRAM_MONITOR_OUTPUT_ID } from '../../shared/program-monitor.js';

interface Peer {
  id: string; ws: WebSocket; engine: boolean; operator: boolean; signedIn: boolean;
  watching: Map<string, boolean>; publishing: Set<string>; microphones: Map<string, string>; alive: boolean;
  outputScope?: string;
  outputAudioEnabled?: boolean;
  monitorOnly?: boolean;
  lastEngineState?: StudioStatus['state'];
  cookie?: string;
  address: string | null;
}

const PRIVATE_FEEDS = ['preview', 'multiview', PROGRAM_MONITOR_OUTPUT_ID];
// Projectors and OBS sources that are not signed in. Each one costs the engine an encoder.
// Screens on this computer have their own places, so visitors cannot use them up.
const MAX_ANONYMOUS_PEERS = 24, MAX_ANONYMOUS_PER_ADDRESS = 12;

// Dedicated signaling channel. Only the renderer can offer an output; only
// authorized operators can publish inputs. Other peers cannot address each other.
export class ProductionHub {
  readonly wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  private peers = new Map<string, Peer>();
  private engine: Peer | null = null;
  private heartbeat: ReturnType<typeof setInterval>;
  onEngineGone: () => void = () => {};
  onEngineHeartbeat: (data: unknown) => void = () => {};
  constructor(
    private isEngine: (req: IncomingMessage) => boolean,
    private state: () => ProductionState,
    private status: () => StudioStatus,
  ) {
    this.wss.on('connection', (ws, req) => this.connect(ws, req));
    this.heartbeat = setInterval(() => {
      for (const peer of this.peers.values()) {
        if (!peer.alive) peer.ws.terminate();
        else { peer.alive = false; peer.ws.ping(); this.refreshRights(peer); }
      }
    }, 15000);
    this.heartbeat.unref();
  }
  /** Signing out or losing a role ends an open socket's private feeds and its
   * right to add inputs. What the audience already sees, and an input already
   * on air, continue: neither may drop in the middle of a service. */
  private refreshRights(peer: Peer) {
    if (!peer.signedIn || peer.engine || peer.outputScope) return;
    try {
      const user = userFromCookieHeader(peer.cookie, false);
      peer.signedIn = !!user; peer.operator = !!user && userCan(user, '*', 'author');
    } catch { return; /* Keep the current rights when the database is busy. */ }
    if (peer.operator) return;
    for (const outputId of PRIVATE_FEEDS) if (peer.watching.delete(outputId)) this.engineSend({ t: 'unwatch', peerId: peer.id, key: `out:${outputId}` });
  }
  send(peer: Peer, message: unknown) {
    if (peer.ws.readyState !== WebSocket.OPEN) return;
    if (peer.outputScope) {
      const value = message as Record<string, unknown>;
      const snapshot = value.state as ProductionState | undefined;
      const previousAudio = peer.outputAudioEnabled;
      if (snapshot) {
        const output = snapshot.outputs.find(item => item.id === peer.outputScope);
        if (peer.outputScope !== 'program' && !output) { peer.ws.close(1008, 'Output is no longer available'); peer.ws.terminate(); return; }
        peer.outputAudioEnabled = peer.outputScope === 'program' || output?.audioEnabled === true;
      }
      if (value.t === 'connected' || value.t === 'status' || value.t === 'state') {
        const status = value.status as StudioStatus | undefined;
        const engineState = status?.state ?? this.status().state;
        if (value.t !== 'connected' && engineState === peer.lastEngineState && previousAudio === peer.outputAudioEnabled) return;
        peer.lastEngineState = engineState;
        peer.ws.send(JSON.stringify({ t: value.t === 'connected' ? 'connected' : 'output-status',
          ...(value.t === 'connected' ? { peerId: peer.id } : {}), outputId: peer.outputScope,
          engineState, audioEnabled: peer.outputAudioEnabled === true }));
      } else if (value.t === 'signal' && value.key === `out:${peer.outputScope}`) {
        peer.ws.send(JSON.stringify({ t: 'signal', peerId: value.peerId, key: value.key, description: value.description, candidate: value.candidate }));
      }
      return;
    }
    peer.ws.send(JSON.stringify(message));
  }
  engineSend(message: unknown) { if (this.engine) this.send(this.engine, message); }
  hasEngine() { return this.engine?.ws.readyState === WebSocket.OPEN; }
  broadcast(message: { t: string; status?: Partial<StudioStatus>; state?: ProductionState }) {
    let encoded: string | undefined;
    for (const peer of this.peers.values()) {
      if (peer.ws.readyState !== WebSocket.OPEN) continue;
      if (peer.outputScope) { this.send(peer, message); continue; }
      if (message.t === 'status') {
        // The engine produced these meters. Monitor sockets only use the
        // engine lifecycle; the operator's control socket still gets every mix.
        if (peer.engine || (peer.monitorOnly && peer.lastEngineState === message.status?.state)) continue;
        peer.lastEngineState = message.status?.state;
      }
      encoded ??= JSON.stringify(message);
      peer.ws.send(encoded);
    }
  }
  /** Which device each input of the other Studio windows really hears. The names
   * describe someone's own hardware, so only operators receive them. */
  private sendMicrophones(peers: Iterable<Peer> = this.peers.values()) {
    for (const peer of peers) {
      if (!peer.operator || peer.engine || peer.outputScope) continue;
      const others = [...this.peers.values()].filter(item => item !== peer).flatMap(item => [...item.microphones]);
      this.send(peer, { t: 'microphones', microphones: Object.fromEntries(others) });
    }
  }
  /** An already capability-authenticated gateway viewer. Never infer operator
   * authority from cookies/headers on the separate viewer listener. */
  attachOutputViewer(ws: WebSocket, outputId: string) {
    if (outputId !== 'program' && !this.state().outputs.some(item => item.id === outputId)) { ws.close(1008, 'Output is no longer available'); return; }
    if ([...PRIVATE_FEEDS, 'recording'].includes(outputId)) { ws.close(1008, 'Output is not shareable'); return; }
    this.connect(ws, { headers: {} } as IncomingMessage, outputId);
  }
  private connect(ws: WebSocket, req: IncomingMessage, outputScope?: string) {
    // First: a socket error without a listener ends the process.
    ws.on('error', () => ws.terminate());
    let frameWindow = Date.now(), frameCount = 0;
    let operator = false;
    let signedIn = false;
    try { if (!outputScope) { const user = userFromCookieHeader(req.headers.cookie); signedIn = !!user; operator = !!user && userCan(user, '*', 'author'); } } catch { /* anonymous output */ }
    const peer: Peer = { id: randomUUID(), ws, engine: !outputScope && this.isEngine(req), operator, signedIn,
      watching: new Map(outputScope ? [[outputScope, false]] : []), publishing: new Set(), microphones: new Map(), alive: true, ...(outputScope ? { outputScope } : {}), ...(signedIn ? { cookie: req.headers.cookie } : {}), address: visitorAddress(req) };
    if (peer.engine && this.engine) { ws.close(1008, 'Renderer already connected'); return; }
    if (!peer.engine && !outputScope && !signedIn) {
      const screens = [...this.peers.values()].filter(item => !item.engine && !item.outputScope && !item.signedIn && (item.address === null) === (peer.address === null));
      if (screens.length >= MAX_ANONYMOUS_PEERS || peer.address !== null && screens.filter(item => addressGroup(item.address!) === addressGroup(peer.address!)).length >= MAX_ANONYMOUS_PER_ADDRESS) { ws.close(1013, 'Too many signed-out screens'); return; }
    }
    this.peers.set(peer.id, peer);
    this.send(peer, { t: 'connected', peerId: peer.id, state: this.state(), status: this.status() });
    if ([...this.peers.values()].some(item => item.microphones.size)) this.sendMicrophones([peer]);
    if (peer.engine) {
      this.engine = peer;
      for (const p of this.peers.values()) {
        for (const [outputId, compactProgram] of p.watching) this.send(peer, { t: 'watch', peerId: p.id, key: `out:${outputId}`, outputId, compactProgram });
        for (const sourceId of p.publishing) {
          this.send(peer, { t: 'publish', peerId: p.id, key: `in:${sourceId}`, sourceId });
          this.send(p, { t: 'publish-ready', peerId: peer.id, key: `in:${sourceId}`, sourceId });
        }
      }
    }
    ws.on('pong', () => { peer.alive = true; });
    ws.on('message', raw => {
      try {
        const m = JSON.parse(raw.toString());
        if (!m || typeof m !== 'object') return;
        if (m.t === 'heartbeat') {
          if (peer.engine && this.engine === peer) this.onEngineHeartbeat(m.heartbeat);
          return;
        }
        if (peer.outputScope) {
          if (Date.now() - frameWindow > 10000) { frameWindow = Date.now(); frameCount = 0; }
          if (++frameCount > 120) { ws.close(1008, 'Output signaling rate exceeded'); return; }
          if ((m.t === 'watch' || m.t === 'unwatch') && m.outputId !== peer.outputScope) return;
          if (!['watch', 'unwatch', 'signal'].includes(m.t)) return;
          if (m.t === 'signal' && (m.key !== `out:${peer.outputScope}`
            || m.description && (m.description.type !== 'answer' || typeof m.description.sdp !== 'string' || m.description.sdp.length > 65536)
            || m.candidate && (typeof m.candidate !== 'object' || JSON.stringify(m.candidate).length > 8192))) return;
        }
        if (m.t === 'watch' || m.t === 'publish') this.refreshRights(peer);
        if (m.t === 'watch' && !peer.engine && typeof m.outputId === 'string') {
          // Private operator feeds cannot become public through a malformed
          // legacy named-output entry using the same reserved identifier.
          const allowed = peer.outputScope ? m.outputId === peer.outputScope : PRIVATE_FEEDS.includes(m.outputId) ? peer.operator :
            m.outputId === 'program' ? peer.signedIn : this.state().outputs.some(o => o.id === m.outputId);
          if (!allowed) return;
          peer.monitorOnly = m.monitorOnly === true;
          const compactProgram = peer.operator && m.outputId === 'program' && m.compactProgram === true;
          peer.watching.set(m.outputId, compactProgram);
          this.engineSend({ t: 'watch', peerId: peer.id, outputId: m.outputId, key: `out:${m.outputId}`, compactProgram });
        } else if (m.t === 'unwatch' && typeof m.outputId === 'string') {
          peer.watching.delete(m.outputId);
          this.engineSend({ t: 'unwatch', peerId: peer.id, key: `out:${m.outputId}` });
        } else if (m.t === 'publish' && peer.operator && typeof m.sourceId === 'string') {
          if (!this.state().sources.some(s => s.id === m.sourceId && ['camera', 'screen', 'microphone'].includes(s.kind))) return;
          if ([...this.peers.values()].some(p => p.id !== peer.id && p.publishing.has(m.sourceId))) {
            this.send(peer, { t: 'error', error: 'That input is connected from another device.' }); return;
          }
          peer.publishing.add(m.sourceId);
          this.engineSend({ t: 'publish', peerId: peer.id, sourceId: m.sourceId, key: `in:${m.sourceId}` });
          if (this.engine) this.send(peer, { t: 'publish-ready', peerId: this.engine.id, sourceId: m.sourceId, key: `in:${m.sourceId}` });
        } else if (m.t === 'unpublish' && typeof m.sourceId === 'string') {
          if (peer.publishing.delete(m.sourceId)) this.engineSend({ t: 'unpublish', peerId: peer.id, key: `in:${m.sourceId}`, sourceId: m.sourceId });
          if (peer.microphones.delete(m.sourceId)) this.sendMicrophones();
        } else if (m.t === 'microphone' && typeof m.microphone === 'string' && peer.publishing.has(m.sourceId)) {
          const name = m.microphone.trim().slice(0, 120);
          if (name === (peer.microphones.get(m.sourceId) ?? '')) return;
          if (name) peer.microphones.set(m.sourceId, name); else peer.microphones.delete(m.sourceId);
          this.sendMicrophones();
        } else if (m.t === 'signal' && typeof m.peerId === 'string' && typeof m.key === 'string') {
          const target = this.peers.get(m.peerId);
          if (!target || peer.engine === target.engine) return;
          const other = peer.engine ? target : peer;
          const valid = (m.key.startsWith('out:') && other.watching.has(m.key.slice(4))) ||
            (m.key.startsWith('in:') && other.publishing.has(m.key.slice(3)));
          if (valid) this.send(target, { t: 'signal', peerId: peer.id, key: m.key, description: m.description, candidate: m.candidate });
        }
      } catch { /* malformed frames have no effects */ }
    });
    ws.on('close', () => {
      this.peers.delete(peer.id);
      if (peer.engine) { this.engine = null; this.onEngineGone(); }
      else this.engineSend({ t: 'peer-left', peerId: peer.id });
      if (peer.microphones.size) this.sendMicrophones();
    });
    if (outputScope) this.engineSend({ t: 'watch', peerId: peer.id, outputId: outputScope, key: `out:${outputScope}` });
  }
  close() { clearInterval(this.heartbeat); for (const peer of this.peers.values()) peer.ws.close(); this.wss.close(); }
}
