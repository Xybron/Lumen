import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import os from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import type { RemotePeerOrder, RemotePeerReport } from '../../../shared/remote-direct.js';
import { decodeRelayFrame, encodeRelayFrame, RelayFrame } from '../../../shared/remote-link.js';
import { privateNetworks } from '../station-remote.js';
import { stationClock } from './clock.js';
import { RemoteFrames } from './frames.js';
import { guard } from './guard.js';
import type { RemoteDirect, RemoteDirectOptions } from './types.js';

// Phones that are connected straight to this computer. Studio's engine page has the connections, because it has
// the pictures. This half talks to that page, decides which addresses either side hears of, and keeps the limits.

const KB = 1024, MESSAGE = 64 * KB, SDP = 32 * KB;
/** After each offer. A phone has one for every network it is on, times two for IPv6. */
const CANDIDATES = 40;
/** Looking for a way again, for one connection. The door counts what one phone starts. */
const PAUSE_MS = 2000, RESTARTS = 30, RESTARTS_MS = 10 * 60_000;
/** Tells an engine page that a newer one took over, so it stays away. */
const REPLACED = 4001;

const phone = z.number().int().positive(), choice = z.object({ program: z.boolean(), scenes: z.boolean() });
const address = z.object({
  candidate: z.string().max(KB), sdpMid: z.string().max(64).nullish(), sdpMLineIndex: z.number().int().min(0).max(64).nullish(), usernameFragment: z.string().max(256).nullish(),
});
const report: z.ZodType<RemotePeerReport> = z.discriminatedUnion('t', [
  z.object({ t: z.literal('offer'), phone, u: z.number().int().positive(), sdp: z.string().max(SDP), pictures: choice, full: z.boolean() }),
  z.object({ t: z.literal('ice'), phone, candidate: address }),
  z.object({ t: z.literal('rest'), rest: z.enum(['scenes', 'all']).nullable() }),
]);

type Interfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;
/** This computer's addresses on networks that a phone can be on too, IPv6 ones of the same adapters included. */
function sharedAddresses(interfaces: Interfaces) {
  const own = new Set(privateNetworks(interfaces).map(network => network.address));
  return new Set(Object.values(interfaces).flatMap(entries => entries?.some(entry => own.has(entry.address)) ? entries.map(entry => entry.address) : []));
}
/** candidate:<foundation> <component> <protocol> <priority> <address> <port> typ <type> … */
const CANDIDATE = /^candidate:\S+ \d+ (\S+) \d+ (\S+) \d+ typ (\S+)/i;
/** What browsers write in place of an address on their own network. Any other name would be looked up on the internet. */
const HIDDEN = /^[\w-]+\.local$/i;

interface Engine { socket: WebSocket; frames: RemoteFrames }
interface Peer {
  phone: number; engine: Engine; options: RemoteDirectOptions; open: boolean;
  /** The newest offer, whether it was answered, and the addresses that came for it. */
  u: number; answered: boolean; candidates: number;
  restarts: number[];
}

export interface RemoteDirectSetup {
  /** This request comes from Studio's engine page. */
  isEngine(req: IncomingMessage): boolean;
  /** This computer's network adapters. */
  networks?(): Interfaces;
  /** Milliseconds that never jump. */
  clock?(): number;
}
export function createRemoteDirect({ isEngine, networks = () => os.networkInterfaces(), clock = stationClock }: RemoteDirectSetup): RemoteDirect {
  let engine: Engine | null = null, rest: RemoteDirect['rest'] = null, last = 0;
  const peers = new Map<number, Peer>(), listeners = new Set<() => void>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * KB });
  wss.on('error', error => console.error('[remote] Studio’s engine page:', error));
  const changed = () => { for (const listener of [...listeners]) guard('news about Studio’s engine', listener)(); };

  /** Whether the other side may hear of this address. TCP ones never lead anywhere here, and an adapter that no
   * phone is on, a VPN's for example, only costs time. */
  function passes(line: string, { via }: RemoteDirectOptions, from: 'engine' | 'phone') {
    const [, protocol, address = '', type] = CANDIDATE.exec(line) ?? [];
    if (protocol?.toLowerCase() !== 'udp' || !isIP(address) && !HIDDEN.test(address)) return false;
    return type !== 'host' || via === 'any' && (from === 'phone' || sharedAddresses(networks()).has(address));
  }
  /** What a phone says about its addresses, however it says it, up to the limit. */
  const named = (peer: Peer, line: string) => ++peer.candidates <= CANDIDATES && passes(line, peer.options, 'phone');
  /** A description made after the search for addresses began has them inside. */
  const cleaned = (sdp: string, keep: (line: string) => boolean) => sdp.replace(/^a=(candidate:.*)\r?\n?/gm, (line, candidate: string) => keep(candidate) ? line : '');

  /** An error in here, or in what the door does with it, ends this one connection, also when it comes later. */
  const attempt = (peer: Peer, run: () => unknown) => guard('a direct connection', run, () => end(peer, 'error'))();
  /** This connection is over, here and in the engine page. `why` is null when the door ended it. */
  function end(peer: Peer, why: 'engine' | 'error' | null) {
    if (!peers.delete(peer.phone)) return;
    const close = encodeRelayFrame(RelayFrame.CLOSE, peer.phone);
    peer.engine.socket.send(close);
    guard('the end of a direct connection', () => peer.engine.frames.received(close))();
    if (why) guard('the end of a direct connection', () => peer.options.onend(why))();
  }
  /** The engine page is gone, and its phones' connections with it. */
  function leave() {
    engine = null; rest = null;
    for (const peer of [...peers.values()]) end(peer, 'engine');
  }

  function connect(socket: WebSocket) {
    const mine: Engine = { socket, frames: new RemoteFrames({
      send: frame => {
        const { kind, phone } = decodeRelayFrame(frame)!, peer = peers.get(phone);
        if (kind === RelayFrame.DATA) socket.send(frame);
        // The door closed the pipe. It may be about to close the connection as well, and then needn't hear of it.
        else if (peer) queueMicrotask(guard('the end of a direct connection', () => end(peer, 'error')));
      },
      waiting: () => socket.bufferedAmount,
      onopen: (pipe, phone) => { const peer = peers.get(phone)!; attempt(peer, () => peer.options.onpipe(pipe)); },
    }) };
    socket.on('error', () => socket.terminate());
    socket.on('close', guard('Studio’s engine page leaving', () => { if (engine === mine) { leave(); changed(); } }));
    socket.on('message', guard('a message from Studio’s engine page', (data: Buffer, binary: boolean) => {
      if (engine === mine) { if (binary) framed(mine, data); else told(String(data)); }
    }));
    const older = engine;
    if (older) { leave(); older.socket.close(REPLACED); }
    engine = mine; changed();
  }
  function framed({ frames }: Engine, data: Buffer) {
    const frame = decodeRelayFrame(data), peer = frame && peers.get(frame.phone);
    if (!frame || !peer) return;
    const again = frame.kind === RelayFrame.OPEN && peer.open;
    if (frame.kind === RelayFrame.CLOSE || again || frame.payload.length > MESSAGE) { end(peer, 'error'); return; }
    peer.open ||= frame.kind === RelayFrame.OPEN;
    // What fails while this is read closes its pipe, and with it the connection.
    frames.received(data);
  }
  function told(text: string) {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return; }
    const { data: message } = report.safeParse(value);
    if (message?.t === 'rest') { if (message.rest !== rest) { rest = message.rest; changed(); } return; }
    const peer = message && peers.get(message.phone);
    if (!peer) return;
    attempt(peer, () => {
      if (message.t === 'ice') return passes(message.candidate.candidate ?? '', peer.options, 'engine') ? peer.options.oncandidate(message.candidate) : undefined;
      const { u, sdp, pictures, full } = message;
      Object.assign(peer, { u, answered: false, candidates: 0 });
      return peer.options.onoffer({ u, sdp: cleaned(sdp, line => passes(line, peer.options, 'engine')), pictures, full });
    });
  }

  return {
    get ready() { return engine !== null; },
    get rest() { return rest; },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    open(options) {
      if (!engine) return null;
      const mine = engine, phone = ++last;
      const peer: Peer = { phone, engine: mine, options, open: false, u: 0, answered: true, candidates: 0, restarts: [] };
      const order = (message: RemotePeerOrder) => { if (peers.has(phone)) mine.socket.send(JSON.stringify(message)); };
      peers.set(phone, peer);
      order({ t: 'open', phone, tiles: options.tiles, pictures: options.pictures, ice: options.ice });
      return {
        answer(u, sdp) {
          if (u !== peer.u || peer.answered || sdp.length > SDP) return;
          peer.answered = true; order({ t: 'answer', phone, u, sdp: cleaned(sdp, line => named(peer, line)) });
        },
        candidate(value) {
          const { data: candidate } = address.safeParse(value);
          if (candidate && named(peer, candidate.candidate)) order({ t: 'ice', phone, candidate });
        },
        restart() {
          const now = clock(); peer.restarts = peer.restarts.filter(at => now - at < RESTARTS_MS);
          if (peer.restarts.length >= RESTARTS || now - (peer.restarts.at(-1) ?? -Infinity) < PAUSE_MS) return;
          peer.restarts.push(now); order({ t: 'restart', phone });
        },
        show(pictures) { order({ t: 'show', phone, pictures }); },
        inside(inside) { order({ t: 'inside', phone, inside }); },
        close() { end(peer, null); },
      };
    },
    handleUpgrade(req, socket, head) {
      socket.on('error', () => socket.destroy());
      guard('Studio’s engine page connecting', () => {
        if (isEngine(req)) wss.handleUpgrade(req, socket, head, connect);
        else socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n', () => socket.destroy());
      }, () => socket.destroy())();
    },
    close() { leave(); for (const client of wss.clients) client.terminate(); wss.close(); },
  };
}
