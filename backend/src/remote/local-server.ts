import type { IncomingMessage, ServerResponse } from 'node:http';
import https from 'node:https';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import { guard } from './guard.js';
import { createLocalPage, refusal } from './local-page.js';
import { LEFT, PHONE_RULES, welcomePhone } from './local-phones.js';
import type { RemoteWiring } from './types.js';

// The HTTPS server behind this computer's own address. Phones share the process that runs the service, so nobody in
// the building may hold more than a bounded number of connections, hold one for long without a request, or keep
// this process busy. One packet has room for thousands of requests or messages, and no link is needed to send it.

export const LOCAL_RULES = {
  ...PHONE_RULES,
  /** Connections at one address of this computer, and from one address. Everyone behind one hotspot or router shares that. */
  most: 256, mostEach: 128,
  /** Connections and requests from one address in `windowMs`. A phone that opens the page needs about 15. */
  asks: 1000,
  /** Requests on one connection that have no answer yet. Browsers send one, some of them a few. */
  waiting: 16,
  /** To agree on the encryption, and then to say what is wanted. */
  greetMs: 10_000,
  /** For a whole request, and for a client that stops reading. A phone's socket has its own pulse. */
  requestMs: 30_000, checkMs: 5000,
  /** For a phone's goodbye after ours. */
  closeMs: 2000,
};
/** For phones to hear that it is over. */
const GOODBYE_MS = 200;

export interface LocalSecret { key: Buffer; cert: Buffer }
export interface LocalListener {
  /** A certificate for new addresses, for connections from now on. Phones trust the authority behind it. */
  renew(secret: LocalSecret): void;
  close(): Promise<void>;
}
export interface LocalServerOptions extends RemoteWiring {
  pages: string; rules?: typeof LOCAL_RULES;
  /** The addresses that it answers at now. */
  origins(): readonly string[];
}

export function createLocalServer({ key, accept, pages, origins, rules = LOCAL_RULES }: LocalServerOptions) {
  const app = createLocalPage({ pages, origins }), each = new Map<string, number>();
  /** Connections that ask for pages, with the number of requests that have no answer yet. */
  const asking = new Map<Duplex, number>();
  // A message is kept in the pieces it came in until it is whole. Browsers and networks make a few, not thousands. (The types don't know these yet.)
  const greeting = { noServer: true, clientTracking: false, maxPayload: 128 * 1024, maxFragments: 64, maxBufferedChunks: 256, closeTimeout: rules.closeMs };
  const greeter = new WebSocketServer(greeting);
  greeter.on('error', () => {});

  /** What each address had of the station's time in this window. */
  const spent = new Map<string, number>(), all = rules.asks + 1; let from = 0;
  function tooMuch(address = '', cost = 1) {
    const now = performance.now();
    if (now - from > rules.windowMs) { from = now; spent.clear(); }
    const sum = (spent.get(address) ?? 0) + cost; spent.set(address, sum);
    return sum > rules.asks;
  }
  function count(socket: Socket) {
    const address = socket.remoteAddress ?? '', open = each.get(address) ?? 0;
    if (open >= rules.mostEach || tooMuch(address)) { socket.destroy(); return; }
    each.set(address, open + 1);
    socket.once('close', () => { const left = each.get(address)! - 1; if (left) each.set(address, left); else each.delete(address); });
  }
  function ask(req: IncomingMessage, res: ServerResponse) {
    const { socket } = req, { remoteAddress } = socket, open = asking.get(socket)! + 1;
    if (socket.destroyed) return;
    // More at a time than any browser sends is a flood, and costs the whole share. What the same device sent on its
    // other connections isn't even read then: a hundred of them together would stop everything for seconds.
    if (tooMuch(remoteAddress, open > rules.waiting ? all : 1)) { for (const other of asking.keys()) if ((other as Socket).remoteAddress === remoteAddress) other.destroy(); return; }
    asking.set(socket, open); res.once('close', () => { if (asking.has(socket)) asking.set(socket, asking.get(socket)! - 1); });
    // Without this Node reads on to the end of a body that nobody wants.
    if (req.headers['content-length'] || req.headers['transfer-encoding']) res.shouldKeepAlive = false;
    app(req, res);
  }
  type Leave = ReturnType<typeof welcomePhone>;
  function greet(req: IncomingMessage, socket: Duplex, head: Buffer, phones: Set<Leave>) {
    const route = /^\/v1\/phone\/([\w-]{22})(?:\?|$)/.exec(req.url ?? '')?.[1];
    asking.delete(socket);
    if (!route || refusal(req, origins())) { socket.destroy(); return; }
    greeter.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => ws.terminate());
      // A link from before the station's key was replaced. The page hears it the way the relay says it.
      if (route !== key.route) { ws.send('{"t":"station","on":false,"local":true}'); ws.close(LEFT, 'unknown'); ws.pause(); return; }
      const { remoteAddress } = socket as Socket, leave = welcomePhone(ws, accept, rules, () => tooMuch(remoteAddress, all));
      phones.add(leave); ws.on('close', () => phones.delete(leave));
    });
  }

  /** Rejects with the system's error when it can't listen there. */
  return async function listen(host: string, port: number, secret: LocalSecret): Promise<LocalListener> {
    const phones = new Set<Leave>(), open = new Set<Socket>();
    const alone = (socket: Duplex, what: string, run: () => void) => guard(what, run, () => socket.destroy())();
    const request = (req: IncomingMessage, res: ServerResponse) => alone(req.socket, 'a request', () => ask(req, res));
    const server = https.createServer({ ...secret, minVersion: 'TLSv1.2', handshakeTimeout: rules.greetMs, headersTimeout: rules.greetMs, requestTimeout: rules.requestMs, connectionsCheckingInterval: rules.checkMs }, request);
    // Node would answer these by itself, however many there are.
    server.on('checkExpectation', request);
    // Later on this means that one connection could not be taken. It goes on listening.
    server.on('error', () => {});
    server.maxConnections = rules.most;
    server.setTimeout(rules.requestMs);
    server.prependListener('connection', (socket: Socket) => alone(socket, 'a connection', () => { open.add(socket); socket.once('close', () => open.delete(socket)); count(socket); }));
    server.prependListener('secureConnection', socket => alone(socket, 'a connection', () => {
      // The first request comes with the end of the handshake, so for some of a flood this is the first chance to stop it.
      if (tooMuch(socket.remoteAddress, 0)) { socket.destroy(); return; }
      asking.set(socket, 0); socket.once('close', () => asking.delete(socket));
    }));
    server.on('upgrade', (req, socket, head) => { socket.on('error', () => socket.destroy()); alone(socket, 'a phone at the door', () => greet(req, socket, head, phones)); });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.off('error', reject); resolve(); }); });
    return {
      renew: next => server.setSecureContext({ ...next, minVersion: 'TLSv1.2' }),
      close: () => new Promise(done => {
        server.close(() => done());
        const end = () => { for (const socket of open) socket.destroy(); };
        if (phones.size) setTimeout(end, GOODBYE_MS); else end();
        for (const leave of phones) guard('a phone’s goodbye', leave)(LEFT, 'left');
      }),
    };
  };
}
