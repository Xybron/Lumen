import { WebSocket } from 'ws';
import type { RemoteIssue } from '../../../shared/remote-control.js';
import { signRelayChallenge, toBase64Url } from '../../../shared/remote-link.js';
import type { StationRemoteCloud } from './cloud.js';
import { RemoteFrames } from './frames.js';
import { guard } from './guard.js';
import type { RemoteWiring } from './types.js';

// One connection to the public relay, from its first byte to its last. relay.ts decides when there is one.

export const SOCKET_TIMES = {
  /** For the HTTP part. Then the relay may wait three seconds for an older connection before it says `ready`. */
  handshake: 10_000, ready: 20_000,
  ping: 10_000, silent: 20_000,
  /** A ping this late means that the computer slept, or that its clock was put right. */
  late: 5000,
  /** For an answer when there is reason to doubt the connection. A stream can fill a church's upload so far that every
   * answer takes seconds, and then a connection that was cut for that may not come back. */
  check: 8000,
  /** The pass is replaced this long before its end. By then cloud.ts has a newer one, unless the cloud is down. */
  renew: 80 * 60_000,
  close: 400,
};
export interface RelayEnd {
  issue: RemoteIssue;
  /** For the log: a close code, an HTTP status, or the system's name for an error. */
  why: string | number;
  /** Ms that phones could use it. 0 when it never got that far. */
  lasted: number;
  /** The pass, when the relay turned it down. */
  refused?: string;
  /** Ms to stay away at least. */
  least?: number;
}
type Pass = Awaited<ReturnType<StationRemoteCloud['pass']>>;
export interface RelaySocketOptions extends RemoteWiring {
  origin: string; version: string;
  /** One for each start of Lumen, so that the relay knows a second computer with the same key from this one coming back. */
  boot: string;
  pass: Pass; cloud: Pick<StationRemoteCloud, 'pass'>;
  times: typeof SOCKET_TIMES; now(): number;
  /** Phones can come. `relayTime` is the relay's time of day: the clock of a church computer can be wrong. */
  onready(said: { stun?: unknown }, relayTime: () => number): void;
  onice(said: object): void;
  /** Called once, unless close() came first. */
  onend(end: RelayEnd): void;
}
export interface RelaySocket { say(message: object): void; /** Find out now whether it still works. */ check(): void; close(): Promise<void> }

const read = (text: string) => { try { return JSON.parse(text); } catch { return null; } };

export function openRelaySocket({ origin, version, boot, key, accept, cloud, times, now, onready, onice, onend, ...options }: RelaySocketOptions): RelaySocket {
  const { host, protocol } = new URL(origin);
  const due = ({ expiresAt }: Pass) => performance.now() + expiresAt - now() - times.renew;
  let { pass } = options, renewAt = due(pass), relayAhead = Date.now() - performance.now();
  let reached = false, since = 0, over = false, ticked = 0, checking = false;
  let deadline: NodeJS.Timeout | undefined, pulse: NodeJS.Timeout | undefined;
  const client = {
    headers: { Authorization: `Bearer ${pass.pass}`, 'User-Agent': `Lumen-Station/${version}` },
    handshakeTimeout: times.handshake, perMessageDeflate: false, maxPayload: 128 * 1024,
    // Node gives each of a server's addresses 250 ms. A stream can fill a church's upload so far that every one of them takes longer.
    autoSelectFamilyAttemptTimeout: 2500,
    finishRequest: (request: import('node:http').ClientRequest) => {
      request.once('socket', socket => socket.once(protocol === 'https:' ? 'secureConnect' : 'connect', () => { reached = true; }));
      request.end();
    },
  };
  const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/v1/station/${key.route}`, client);
  const say = (message: object) => { if (!over) ws.send(JSON.stringify(message)); };
  const frames = new RemoteFrames({
    send: frame => ws.send(frame), waiting: () => ws.bufferedAmount,
    onopen: (pipe, phone) => guard('a new phone', accept, () => pipe.close('error'))(pipe, 'internet', () => say({ t: 'in', phone })),
  });
  const stop = () => { over = true; clearTimeout(limit); clearTimeout(deadline); clearInterval(pulse); };
  const end = (issue: RemoteIssue, why: string | number, more: Partial<RelayEnd> = {}) => {
    if (over) return;
    stop(); ws.terminate();
    onend({ issue, why, lasted: since && performance.now() - since, ...more });
    frames.ended();
  };
  const limit = setTimeout(guard('waiting for the relay', () => end('service', 'silent')), times.ready); limit.unref();

  /** Whatever comes is an answer. */
  function ping(quick: boolean) {
    ws.send('ping');
    if (deadline && (checking || !quick)) return;
    clearTimeout(deadline); checking = quick;
    // What came while the station was busy is read before it is judged.
    const judge = guard('the relay’s silence', () => { if (deadline === mine) end('internet', 'silent'); });
    const mine = deadline = setTimeout(() => setImmediate(judge), quick ? times.check : times.silent); mine.unref();
  }
  function tick() {
    const jumped = Math.abs(now() - ticked - times.ping) > times.late;
    ticked = now(); ping(jumped);
    return jumped || performance.now() >= renewAt ? renew() : undefined;
  }
  /** While the cloud is down the old pass goes on. When that ends, so does this connection, and the next one says why. */
  async function renew() {
    const next = await cloud.pass(key.route).catch(() => null);
    if (over || !next) return;
    renewAt = due(next);
    if (next.pass !== pass.pass) say({ t: 'pass', pass: next.pass });
    pass = next;
  }
  async function heard(text: string) {
    if (text === 'ping') { ws.send('pong'); return; }
    const said = read(text);
    if (since) { if (said?.t === 'ice') onice(said); }
    else if (said?.t === 'challenge') say({ t: 'proof', publicKey: toBase64Url(key.publicKey), signature: await signRelayChallenge(key, host, said.nonce), boot });
    else if (said?.t === 'ready') {
      since = performance.now(); ticked = now(); clearTimeout(limit);
      pulse = setInterval(guard('the relay’s pulse', tick), times.ping); pulse.unref();
      onready(said, () => performance.now() + relayAhead);
    }
  }

  ws.on('error', guard('an error of the relay’s socket', (error: NodeJS.ErrnoException) => end(reached || error.code === 'ECONNREFUSED' ? 'service' : 'internet', error.code ?? 'error')));
  ws.on('close', guard('the end of the relay’s socket', (code: number) => end(code === 4005 ? 'other-computer' : 'service', code, code === 4003 ? { refused: pass.pass } : {})));
  ws.on('unexpected-response', guard('an answer from the relay', (_request, { statusCode = 0, headers }) => end('service', statusCode, {
    refused: statusCode === 401 ? pass.pass : undefined, least: Math.min(Number(headers['retry-after']) * 1000 || 0, 60_000),
  })));
  ws.on('upgrade', guard('the relay’s greeting', ({ headers }) => { const time = Date.parse(headers.date ?? ''); if (time) relayAhead = time - performance.now(); }));
  ws.on('message', guard('a message from the relay', (data: Buffer, binary: boolean) => {
    if (over) return;
    clearTimeout(deadline); deadline = undefined;
    if (!binary) return heard(data.toString());
    if (since) frames.received(new Uint8Array(data.buffer, data.byteOffset, data.length));
  }));
  return {
    say, check: () => { if (since && !over) ping(true); },
    close() {
      const open = !over && ws.readyState === WebSocket.OPEN;
      stop(); frames.ended();
      if (!open) { ws.terminate(); return Promise.resolve(); }
      return new Promise(done => {
        const late = setTimeout(() => { ws.terminate(); done(); }, times.close);
        ws.once('close', () => { clearTimeout(late); done(); });
        ws.close(1000);
      });
    },
  };
}
