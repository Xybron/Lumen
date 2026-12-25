import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import express from 'express';
import type { PhoneMessage, RemoteAction, RemoteArea, RemoteLinkInput, RemoteLinks, RemoteLocal, RemotePath, RemoteReady, StationMessage } from '../../../shared/remote-control.js';
import { connectAsPhone, decodeRemoteLink, RemotePipe, type SecureChannel } from '../../../shared/remote-link.js';
import type {
  AcceptRemotePipe, RemoteCloud, RemoteDesk, RemoteDirect, RemoteDirectOptions, RemoteDirectPeer, RemoteDone, RemoteIce, RemoteLocalAccess, RemotePictureChoice, RemoteReach, RemoteRelay,
  RemoteSection, RemoteStationOptions, RemoteVisitor, RemoteWiring,
} from '../../src/remote/types.js';
import { testTempDir } from '../../../scripts/test-temp.mjs';

// Phones that speak the real protocol, and a station whose other parts are played. Backend modules look up
// the data folder when they load, so they come after it is set to a temporary one.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-remote-');
delete process.env.LUMEN_DISTRIBUTION;
const { DATA_DIR } = await import('../../src/paths.js');
assert.equal(DATA_DIR, process.env.LUMEN_DATA_DIR, 'a test must never touch the real data folder');
const { initDb } = await import('../../src/db.js'); initDb();
const { createUser, login, setGrant } = await import('../../src/auth.js');
export const { ProductionError } = await import('../../src/production-store.js');
const { createRemoteLinks } = await import('../../src/remote/index.js');

export const random = (bytes: number) => randomBytes(bytes).toString('base64url');
/** Real time for crypto and files, which run beside the timers a test moves. */
export async function settle(ms = 4) { const from = performance.now(); do await new Promise(resolve => setImmediate(resolve)); while (performance.now() - from < ms); }
type Look<T> = T | undefined | null | false;
export async function until<T>(what: string, look: () => Look<T> | Promise<Look<T>>, ms = 10_000): Promise<T> {
  for (const from = performance.now(); ;) {
    const found = await look();
    if (found) return found;
    if (performance.now() - from > ms) assert.fail(`never came: ${what}`);
    await settle(1);
  }
}

// ── Time ────────────────────────────────────────────────────────────────────
/** A timer that stands still until the test moves it. */
class StillTimer {
  /** Tells which code made it. Only read when asked for: that takes long. */
  readonly from = new Error();
  constructor(timers: Set<StillTimer>, readonly run: () => void, public at: number, readonly every: number | null) { timers.add(this); }
  unref() { return this; } ref() { return this; } hasRef() { return false; } refresh() { return this; }
}
/** Both clocks and every timer. Node's own mock timers mix up the timers of one test with those of the next. */
export function testTime(t: TestContext) {
  const { setTimeout, clearTimeout, setInterval, clearInterval } = globalThis, timers = new Set<StillTimer>();
  let passed = 0;
  const make = (repeats: boolean) => (run: (...values: unknown[]) => void, ms = 0, ...values: unknown[]) => new StillTimer(timers, () => run(...values), passed + ms, repeats ? ms : null);
  const clear = (timer: unknown) => { if (!timers.delete(timer as StillTimer)) clearTimeout(timer as NodeJS.Timeout); };
  Object.assign(globalThis, { setTimeout: make(false), setInterval: make(true), clearTimeout: clear, clearInterval: clear });
  const restore = () => { Object.assign(globalThis, { setTimeout, clearTimeout, setInterval, clearInterval }); };
  t.after(restore);
  const time = {
    at: 5_000_000, day: new Date(2026, 11, 27, 9, 30).getTime(),
    clock: () => time.at, now: () => time.day, restore,
    /** Timers the door left behind. */
    left: () => [...timers].filter(({ from }) => from.stack!.includes('/src/remote/')).length,
    async forward(ms: number, step = 1000) {
      for (let left = ms; left > 0; left -= step) {
        const part = Math.min(step, left);
        time.at += part; time.day += part; passed += part;
        for (let next; (next = [...timers].filter(({ at }) => at <= passed).sort((a, b) => a.at - b.at)[0]);) { if (next.every === null) timers.delete(next); else next.at += next.every; next.run(); }
        await settle(2);
      }
    },
    /** For what takes a while at the station. */
    async during<T>(work: Promise<T>) {
      let done = false; void work.catch(() => {}).then(() => { done = true; });
      while (!done) await time.forward(50);
      return work;
    },
  };
  return time;
}
export type TestTime = ReturnType<typeof testTime>;

// ── The other parts ─────────────────────────────────────────────────────────
/** Methods named here throw, as if that part had a bug. */
class Fake {
  readonly broken = new Set<string>();
  protected try(name: string) { if (this.broken.has(name)) throw new Error(`the fake ${name} fell over`); }
}
export class FakeDesk extends Fake implements RemoteDesk {
  private readonly map = new Map<string, RemoteSection>(); private readonly listeners = new Set<() => void>();
  /** Like the real one: another start each time, so versions from before a restart mean nothing. */
  private readonly start = random(6); private count = 0;
  readonly acted: { phone: string; name: string; action: RemoteAction; at: number }[] = [];
  readonly looks: { phone: string; name: string; view: { visible: boolean; areas: RemoteArea[] } | null }[] = [];
  readonly held = new Map<string, RemoteArea[]>();
  closed = false; loud: number | null = .5; levels = 0;
  onact: (visitor: RemoteVisitor, action: RemoteAction, at: number) => RemoteDone | Promise<RemoteDone> = () => ({ ok: true });
  onask: (visitor: RemoteVisitor, question: any) => unknown = () => [];
  constructor() {
    super();
    this.set('engine', { state: 'on', recording: false, streaming: false, rest: null }); this.set('program', { sceneId: 'wide', name: 'Wide', run: 'r1' });
    this.set('scenes', [{ id: 'wide', name: 'Wide', background: '#000' }], 'scenes'); this.set('audio', { source: 'main', name: 'Desk', volume: 1, muted: false }, 'audio');
    this.set('channel:bible', { id: 'bible', live: null }, 'scripture'); this.set('hold:scripture', null, 'scripture');
  }
  /** Something phones see changes. */
  set(name: string, d: unknown, area: RemoteArea | null = null) { this.map.set(name, { v: `${this.start}.${++this.count}`, d, area }); for (const listener of this.listeners) listener(); }
  remove(name: string) { this.map.delete(name); for (const listener of this.listeners) listener(); }
  sections() { this.try('sections'); return this.map; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  get watched() { return this.listeners.size; }
  async act(visitor: RemoteVisitor, action: RemoteAction, at: number) { this.acted.push({ phone: visitor.phone, name: visitor.name, action, at }); this.try('act'); return await this.onact(visitor, action, at); }
  async ask(visitor: RemoteVisitor, question: any): Promise<any> { this.try('ask'); return await this.onask(visitor, question); }
  look({ phone, name }: { phone: string; name: string }, view: { visible: boolean; areas: RemoteArea[] } | null) { this.looks.push({ phone, name, view }); this.try('look'); }
  holding(phone: string) { this.try('holding'); return this.held.get(phone) ?? []; }
  async available(): Promise<RemoteArea[]> { this.try('available'); return ['scenes', 'scripture', 'audio']; }
  level() { this.levels++; this.try('level'); return this.loud; }
  close() { this.closed = true; }
}

export class FakePeer extends Fake implements RemoteDirectPeer {
  readonly did: unknown[][] = []; over = false;
  constructor(readonly options: RemoteDirectOptions) { super(); }
  private note(name: string, ...values: unknown[]) { this.did.push([name, ...values]); this.try(name); }
  answer(u: number, sdp: string) { this.note('answer', u, sdp); }
  candidate(candidate: RTCIceCandidateInit) { this.note('candidate', candidate); }
  restart() { this.note('restart'); }
  show(pictures: RemotePictureChoice) { this.note('show', pictures); }
  inside(on: boolean) { this.note('inside', on); }
  close() { if (this.over) return; this.gone(); this.note('close'); }
  private ends: ReturnType<typeof pipes> | null = null;
  private gone() { this.over = true; this.ends?.station.ended(); this.ends?.phone.ended(); }
  /** The engine page says that this connection is over. */
  end(why: 'engine' | 'error') { if (this.over) return; this.gone(); this.options.onend(why); }
  /** The data channel opened. Gives the phone's end of it. */
  open() {
    this.ends = pipes(() => { queueMicrotask(() => this.end('error')); });
    this.options.onpipe(this.ends.station);
    return this.ends.phone;
  }
}
export class FakeDirect extends Fake implements RemoteDirect {
  ready = true; readonly rest = null; readonly peers: FakePeer[] = []; closed = false;
  subscribe() { return () => {}; }
  open(options: RemoteDirectOptions) { this.try('open'); if (!this.ready) return null; const peer = new FakePeer(options); this.peers.push(peer); return peer; }
  handleUpgrade() {}
  close() { this.closed = true; }
}
export class FakeRelay extends Fake implements RemoteRelay {
  service: RemoteRelay['service'] = { state: 'idle', issue: null };
  readonly wants: boolean[] = []; nudges = 0; closed = false; readonly asked: string[] = []; readonly forgotten: string[] = [];
  private readonly listeners = new Set<() => void>();
  constructor(readonly wiring: RemoteWiring) { super(); }
  set(service: Partial<RemoteRelay['service']>) { this.service = { ...this.service, ...service }; for (const listener of this.listeners) listener(); }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  want(on: boolean) { this.wants.push(on); this.try('want'); this.set({ state: on ? 'on' : 'idle' }); }
  nudge() { this.nudges++; this.try('nudge'); }
  async ice(who: string): Promise<RemoteIce> { this.asked.push(who); this.try('ice'); return { stun: [{ urls: 'stun:one' }], turn: [{ urls: 'turn:one', username: who, credential: 'x' }] }; }
  forget(who: string) { this.forgotten.push(who); this.try('forget'); }
  async close() { this.closed = true; this.try('close'); }
}
export class FakeLocal extends Fake implements RemoteLocalAccess {
  readonly wants: boolean[] = []; ready = false; closed = false;
  private readonly listeners = new Set<() => void>();
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  /** The computer joined another network. */
  moved() { for (const listener of this.listeners) listener(); }
  constructor(readonly wiring: RemoteWiring) { super(); }
  async view(): Promise<RemoteLocal> { this.try('view'); return { on: this.ready, issue: this.ready ? null : 'not-set-up', canSetUp: true, fingerprint: null, addresses: [] }; }
  async setUp() { this.try('setUp'); this.ready = true; }
  async certificate() { this.try('certificate'); return this.ready ? Buffer.from('certificate') : null; }
  want(on: boolean) { this.wants.push(on); this.try('want'); }
  async close() { this.closed = true; this.try('close'); }
}
export class FakeCloud extends Fake implements RemoteCloud {
  email = true; askAgainBefore: number | undefined; passes = 0; readonly codes: { address: string; code: string }[] = [];
  async pass() { this.passes++; this.try('pass'); return { pass: 'a.b', expiresAt: Infinity, email: this.email, ...(this.askAgainBefore && { askAgainBefore: this.askAgainBefore }) }; }
  async emailCode(message: { address: string; code: string }) { this.try('emailCode'); this.codes.push(message); }
}
export class FakeReach extends Fake implements RemoteReach { issue: RemoteReach['issue'] = null; checks = 0; async check() { this.checks++; this.try('check'); } }

// ── A phone ─────────────────────────────────────────────────────────────────
/** Two ends of one connection. `closing`: the station closed its end. */
export function pipes(closing?: () => void) {
  let phone!: RemotePipe, station!: RemotePipe;
  phone = new RemotePipe({ send: bytes => queueMicrotask(() => station.received(bytes)), close: () => queueMicrotask(() => station.ended()) });
  station = new RemotePipe({ send: bytes => queueMicrotask(() => phone.received(bytes)), close: () => { closing?.(); queueMicrotask(() => phone.ended()); } });
  return { phone, station };
}
type Said<T extends StationMessage['t']> = Extract<StationMessage, { t: T }>;
/** One connection, seen from the phone. */
export class Line {
  readonly heard: StationMessage[] = []; admitted = 0; private read = 0;
  constructor(readonly channel: SecureChannel, readonly path: RemotePath) { channel.listen(value => { this.heard.push(value as StationMessage); }); }
  get closed() { return this.channel.closed; }
  async send(...messages: (PhoneMessage | object)[]) { for (const message of messages) await this.channel.send(message); }
  /** The next message of this kind, past what was looked at before. */
  async next<T extends StationMessage['t']>(t: T): Promise<Said<T>> {
    const at = await until(`${t}, after ${JSON.stringify(this.heard.slice(this.read).map(message => message.t))}`, () => { const at = this.heard.findIndex((message, index) => index >= this.read && message.t === t); return at < 0 ? null : at + 1; });
    this.read = at;
    return this.heard[at - 1] as Said<T>;
  }
  /** Everything said since the last look. A ping comes back after it. */
  async rest() {
    const at = Math.random(); await this.send({ t: 'ping', at });
    const end = await until('pong', () => { const index = this.heard.findIndex(message => message.t === 'pong' && message.at === at); return index < 0 ? null : index + 1; });
    const said = this.heard.slice(this.read, end - 1); this.read = end;
    return said;
  }
  async gone() { await until('the end of this connection', () => this.closed); }
}
export interface HelloOptions { path?: RemotePath; name?: string | null; have?: Record<string, string> | null; n?: number; accept?: AcceptRemotePipe; pipe?: RemotePipe; url?: string }
/** One browser with its token. `reload()` gives it a new page. */
export class Phone {
  page = random(16); n = 0; device = 'iPhone';
  constructor(readonly station: { readonly relay: FakeRelay }, public name: string, public url: string, readonly token = random(32)) {}
  reload() { this.page = random(16); this.n = 0; return this; }
  /** The handshake alone. */
  async connect({ path = 'internet', accept = this.station.relay.wiring.accept, pipe, url = this.url }: HelloOptions = {}) {
    let end = pipe, line: Line | undefined, admitted = 0;
    if (!end) { const pair = pipes(); end = pair.phone; accept(pair.station, path, () => { admitted++; if (line) line.admitted = admitted; }); }
    line = new Line(await connectAsPhone(end, { station: decodeRemoteLink(url.split('#')[1])!.station }), path);
    line.admitted = admitted;
    return line;
  }
  greeting({ name = this.name, have = {}, n = ++this.n, url = this.url }: HelloOptions = {}): PhoneMessage {
    const secret = Buffer.from(decodeRemoteLink(url.split('#')[1])!.secret).toString('base64url');
    return { t: 'hello', v: 1, n, secret, page: this.page, token: this.token, device: this.device, ...(name !== null && { name }), ...(have && { have }) };
  }
  /** A connection that said hello. */
  async hello(options: HelloOptions = {}) { const line = await this.connect(options); await line.send(this.greeting(options)); return line; }
  /** A connection that was welcomed and has its first state. */
  async join(options: HelloOptions = {}) { const line = await this.hello(options); await line.next('welcome'); if (options.have !== null) await line.next('state'); return line; }
  /** What this phone has on its screen. */
  view(areas: RemoteArea[], pictures: Partial<RemotePictureChoice> = {}, visible = true): PhoneMessage { return { t: 'view', n: ++this.n, visible, areas, pictures: { program: false, scenes: false, ...pictures } }; }
}

// ── The station ─────────────────────────────────────────────────────────────
export interface StationSetup extends Partial<RemoteStationOptions> { time?: TestTime; started?: boolean; noLocal?: boolean }
export type TestStation = Awaited<ReturnType<typeof testStation>>;
export const anyone: RemoteLinkInput = { name: 'Sunday team', areas: 'all', who: 'link', people: [], ask: false, until: 'off' };
/** Someone signed in who may change every channel, unless other grants are given. */
export function person(name = random(6), grants: [string, string][] = [['*', 'author']]) {
  const user = createUser(name, name, 'test-password')!;
  for (const [channel, role] of grants) setGrant(user.id, channel, role);
  return { id: user.id, cookie: `lumen_session=${login(name, 'test-password')!.sessionId}` };
}
let operator: ReturnType<typeof person> | undefined;

export async function testStation(t: TestContext, { time = testTime(t), started = true, noLocal = false, directory, ...rest }: StationSetup = {}) {
  const folder = directory ?? `${await testTempDir('lumen-remote-links-')}/remote-links`, me = operator ??= person();
  const desk = new FakeDesk(), direct = new FakeDirect(), cloud = new FakeCloud(), reach = new FakeReach(), relays: FakeRelay[] = [], locals: FakeLocal[] = [];
  const said = { ready: { ok: true } as RemoteReady, plan: true, used: 0, changed: 0, notAllowed: new Set<string>() };
  const station = await createRemoteLinks({
    directory: folder, station: () => 'Grace Chapel', ready: () => said.ready, used: () => { said.used++; }, changed: () => { said.changed++; },
    assertPlan: () => { if (!said.plan) throw new ProductionError(402, 'Remote Control requires Lumen Pro.'); }, allowed: id => !said.notAllowed.has(id),
    desk, direct, cloud, reach, now: time.now, clock: time.clock,
    relay: wiring => { const relay = new FakeRelay(wiring); relays.push(relay); return relay; },
    local: wiring => { if (noLocal) return null; const local = new FakeLocal(wiring); locals.push(local); return local; }, ...rest,
  });
  if (started) station.start();
  const app = express(); app.use(express.json()); app.use('/api', station.router);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/remote-links`;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await station.close(); });
  /** A request as the dialog makes it. */
  const ask = (method: string, to = '', body?: unknown, cookie = me.cookie) =>
    fetch(`${base}${to}`, { method, headers: { Cookie: cookie, ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const api = async (method: string, to = '', body?: unknown): Promise<RemoteLinks> => {
    const answer = await ask(method, to, body), text = await answer.text();
    assert.equal(answer.status, 200, `${method} ${to}: ${text}`);
    return JSON.parse(text);
  };
  const at = {
    station, time, desk, direct, cloud, reach, relays, locals, said, directory: folder, me, ask, api,
    get relay() { return relays.at(-1)!; }, get local() { return locals.at(-1)!; },
    view: () => api('GET'),
    /** The newest link after making one. */
    async link(input: Partial<RemoteLinkInput> = {}) { return (await api('POST', '', { ...anyone, ...input })).links.at(-1)!; },
    phone: (name: string, link: { url: string }, token?: string) => new Phone(at, name, link.url, token),
    /** The station closes a connection a moment after its last message. */
    async gone(...lines: Line[]) { for (let count = 0; count < 100 && lines.some(line => !line.closed); count++) await time.forward(1000); for (const line of lines) await line.gone(); },
    async answer(allow: boolean, name?: string) {
      const card = (await api('GET')).requests.find(request => !name || request.name === name);
      assert.ok(card, 'nobody is waiting');
      return api('POST', `/requests/${card.id}`, { allow });
    },
  };
  return at;
}
