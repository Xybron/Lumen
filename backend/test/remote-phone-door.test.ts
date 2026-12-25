import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { decodeRemoteLink, type RemotePipe } from '../../shared/remote-link.js';
import { stationClock } from '../src/remote/clock.js';
import type { AcceptRemotePipe } from '../src/remote/types.js';
import { FakeDesk, pipes, testStation, until, type StationSetup, type TestTime } from './helpers/remote-fakes.js';

// The phone page's own library against the real door, in real time. A relay that only passes things on is played
// here, and so are the few parts of a browser that the library uses.

class Storage {
  private readonly map = new Map<string, string>();
  getItem(key: string) { return this.map.get(key) ?? null; }
  setItem(key: string, value: string) { this.map.set(key, value); }
  removeItem(key: string) { this.map.delete(key); }
}
/** The station the sockets lead to. Null while it is away. */
let accept: AcceptRemotePipe | null = null;
const sockets: Socket[] = [];
class Socket {
  static readonly OPEN = 1;
  readyState = 0; onopen: any; onmessage: any; onclose: any;
  /** The network swallows everything, and nobody hears about it. */
  dead = false;
  private pipe: RemotePipe | null = null;
  constructor() {
    sockets.push(this);
    queueMicrotask(() => {
      if (!accept) { this.readyState = 3; this.onclose?.(); return; }
      this.readyState = 1; this.onopen?.(); const { phone, station } = pipes(); this.pipe = phone;
      phone.read(bytes => { if (!this.dead) this.onmessage?.({ data: bytes.slice().buffer }); }, () => { this.readyState = 3; this.onclose?.(); });
      accept(station, 'internet', () => {}); this.onmessage?.({ data: '{"t":"station","on":true}' });
    });
  }
  send(data: ArrayBuffer | string) {
    if (this.dead) return;
    if (data === 'ping') queueMicrotask(() => this.onmessage?.({ data: 'pong' })); else this.pipe?.send(new Uint8Array(data as ArrayBuffer));
  }
  close() { this.readyState = 3; this.pipe?.close(); }
}
const { fetch } = globalThis, page = globalThis as any;
Object.defineProperty(page, 'navigator', { value: { onLine: true }, configurable: true });
Object.assign(page, {
  WebSocket: Socket, document: { cookie: '', hidden: false }, sessionStorage: new Storage(), localStorage: new Storage(),
  // Tickets go to the relay. Everything else here is the dialog.
  fetch: (url: string, options?: RequestInit) => url.startsWith('/v1/') ? Promise.resolve(new Response('{}')) : fetch(url, options),
});
const { Visit } = await import('../../frontend/src/remote/lib/visit.js');
const { TIMES } = await import('../../frontend/src/remote/lib/times.js');

let ahead = 0;
const time = { clock: () => stationClock() + ahead, now: () => Date.now() + ahead } as TestTime;
async function station(t: TestContext, options: StationSetup = {}) {
  const at = await testStation(t, { time, ...options }); accept = (...values) => at.relay.wiring.accept(...values);
  return at;
}
function phone(t: TestContext, link: { url: string }, storage = new Storage()) {
  page.localStorage = storage; const stages: string[] = [];
  const visit = new Visit({ link: decodeRemoteLink(link.url.split('#')[1])!, url: 'ws://relay', local: false, device: Promise.resolve('iPhone'), times: TIMES },
    { show: stage => { stages.push(stage.at); }, changed: () => {}, direct: () => {} });
  visit.start(); t.after(() => visit.close());
  const stage = (at: string, fits: (stage: any) => boolean = () => true) =>
    until(`${at}, after ${stages}`, () => { const stage: any = visit.door.stage; return stage.at === at && fits(stage) && stage; });
  return { visit, storage, stage, sections: () => visit.sections.values as any, on: () => until('a good connection', () => visit.health.connection === 'on') };
}
async function joined(t: TestContext, link: { url: string }) {
  const ruth = phone(t, link); await ruth.stage('name'); ruth.visit.answer({ t: 'name', name: 'Ruth' }); await ruth.stage('in'); await ruth.on();
  return ruth;
}

test('someone joins, looks, taps and asks, until the link ends', async t => {
  const at = await station(t), link = await at.link(), { visit, stage, sections } = await joined(t, link), looks = () => at.desk.looks.at(-1)?.view;
  assert.equal(visit.me!.name, 'Ruth'); assert.deepEqual(sections().ready, { ok: true }); assert.equal(visit.kept!.title!.station, 'Grace Chapel');
  visit.look({ areas: ['scenes'], scenes: true }); await until('the view', () => looks()?.areas[0] === 'scenes');
  at.desk.onact = (_visitor, action) => { at.desk.set('program', { sceneId: (action as any).scene, run: 'r2' }); return { ok: true }; };
  assert.deepEqual(await visit.act({ do: 'take', scene: 'close', how: 'cut', saw: 'r1' }), { ok: true }); assert.equal(sections().program.sceneId, 'close', 'it is there before the answer');
  assert.ok(Math.abs(at.desk.acted[0].at - time.clock()) < 1500, 'in the station’s time');
  at.desk.onask = () => [{ id: 'kjv', name: 'KJV' }]; assert.deepEqual(await visit.ask({ ask: 'versions' }), [{ id: 'kjv', name: 'KJV' }]);
  await at.api('PATCH', `/${link.id}`, { areas: ['scripture'] }); await until('less to see', () => !sections().scenes && sections()['channel:bible']);
  visit.see(false); await until('nobody looks', () => looks()?.visible === false); visit.see(true); await until('someone looks', () => looks()?.visible); await stage('in');
  at.said.ready = { ok: false, reason: 'plan', message: 'The remote is paused.' }; await until('paused', () => sections().ready?.ok === false); at.said.ready = { ok: true };
  await at.api('PATCH', `/${link.id}`, { on: false }); const { reason, againAt } = await stage('refused'); assert.deepEqual([reason, againAt], ['ended', null]);
  await at.api('PATCH', `/${link.id}`, { on: true }); visit.see(false); visit.see(true); await stage('in'); assert.equal((await at.view()).links[0].phones.length, 1, 'the same phone');
});

test('a connection dies without a word right after a tap: it runs once, and its answer arrives', async t => {
  const at = await station(t), { visit, on } = await joined(t, await at.link());
  at.desk.onact = () => { sockets.at(-1)!.dead = true; return { ok: true }; };
  const result = await visit.act({ do: 'take', scene: 'wide', how: 'cut', saw: 'r1' });
  if (!result.ok) assert.deepEqual(await (result as any).later, { ok: true }); assert.equal(at.desk.acted.length, 1);
  await on(); assert.equal((await at.view()).links[0].phones.length, 1);
});

test('state and taps move to a direct connection, and back when it breaks', async t => {
  const at = await station(t), { visit, sections, on } = await joined(t, await at.link()), path = () => visit.lanes.open?.path;
  visit.send({ t: 'rtc-start', n: 1, via: 'any' }); const peer = await until('a peer', () => at.direct.peers[0]); visit.open(peer.open(), 'direct'); await until('direct', () => path() === 'direct'); await on();
  const [before] = sockets.slice(-1); before.dead = true; at.desk.set('program', { sceneId: 'one' }); await until('state there', () => sections().program.sceneId === 'one');
  assert.deepEqual(await visit.act({ do: 'hide', channel: 'bible', hidden: true }), { ok: true }); before.dead = false;
  peer.end('error'); await until('the relay', () => path() === 'internet'); await on(); at.desk.set('program', { sceneId: 'two' }); await until('state here', () => sections().program.sceneId === 'two');
  assert.deepEqual(await visit.act({ do: 'hide', channel: 'bible', hidden: false }), { ok: true }); assert.equal(at.desk.acted.length, 2);
});

test('someone asks at the computer: a reload, no, once more, yes, and removed', async t => {
  const at = await station(t), link = await at.link({ ask: true }), first = phone(t, link); t.after(() => { ahead = 0; });
  await first.stage('name'); first.visit.answer({ t: 'name', name: 'Ruth' }); const { number } = await first.stage('approval'); assert.equal((await at.view()).requests[0].number, number);
  first.visit.close(); const { visit, stage } = phone(t, link, first.storage); assert.equal((await stage('approval')).number, number, 'the same number, and no question');
  await at.answer(false); const no = await stage('refused'); assert.equal(no.reason, 'declined'); assert.ok(no.againAt - Date.now() > 25_000 && no.againAt - Date.now() <= 30_000);
  ahead += 31_000; visit.answer({ t: 'again' }); assert.notEqual((await stage('approval')).number, number);
  await at.answer(true); await stage('in'); const [known] = (await at.view()).links[0].phones; assert.equal(known.letIn, 'operator');
  await at.api('DELETE', `/${link.id}/phones/${known.id}`); assert.equal((await stage('refused')).reason, 'removed');
});

test('an emailed code', async t => {
  const at = await station(t), { visit, stage } = phone(t, await at.link({ who: 'people', people: ['ruth@example.com'] }));
  await stage('email'); visit.answer({ t: 'email', name: 'Ruth', address: 'nonsense' }); await stage('email', ({ problem, busy }) => problem === 'email' && !busy);
  visit.answer({ t: 'email', name: 'Ruth', address: 'Ruth@example.com' }); const { address, resendAt } = await stage('code'); assert.equal(address, 'ruth@example.com'); assert.ok(resendAt > Date.now() + 55_000);
  const { code } = await until('an email', () => at.cloud.codes[0]); visit.answer({ t: 'code', code: code === '000000' ? '000001' : '000000' }); await stage('code', ({ problem }) => problem === 'code');
  visit.answer({ t: 'code', code }); await stage('in'); assert.equal((await at.view()).links[0].phones[0].email, 'ruth@example.com');
});

test('leaving forgets the phone, on both sides', async t => {
  const at = await station(t), { visit, stage } = await joined(t, await at.link()), { token } = visit.kept!;
  await visit.leave(); await stage('name'); assert.notEqual(visit.kept!.token, token); assert.deepEqual((await at.view()).links[0].phones, []);
});

test('Lumen starts again, and then with a new key', async t => {
  const at = await station(t), link = await at.link(), { visit, stage, sections, storage } = await joined(t, link);
  at.desk.set('program', { sceneId: 'old' }); await until('old', () => sections().program.sceneId === 'old');
  accept = null; await at.station.close(); const desk = new FakeDesk(); desk.set('program', { sceneId: 'new' });
  const next = await station(t, { directory: at.directory, desk }); await until('new', () => sections().program?.sceneId === 'new'); assert.equal(visit.door.stage.at, 'in');
  await next.api('POST', '/new-key'); assert.equal((await stage('refused')).reason, 'ended');
  await phone(t, await next.link()).stage('name'); assert.equal((await phone(t, link, storage).stage('refused')).reason, 'ended', 'an address of the old key');
});

test('eighteen people join at once', async t => {
  const at = await station(t), link = await at.link(), all = Array.from({ length: 18 }, () => phone(t, link)); await Promise.all(all.map(({ stage }) => stage('name')));
  for (const [index, { visit }] of all.entries()) visit.answer({ t: 'name', name: `P${index % 3}` });
  await until('sixteen', () => all.filter(({ visit }) => visit.door.stage.at === 'in').length === 16);
  await until('two who wait', () => all.filter(({ visit }) => (visit.door.stage as any).reason === 'full').length === 2);
  assert.equal(new Set(all.map(({ visit }) => visit.me?.name).filter(Boolean)).size, 16, 'each with a name of its own');
});
