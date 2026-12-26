import path from 'node:path';
import type { StationKey } from '../../../shared/remote-link.js';
import { ProductionError } from '../production-store.js';
import { stationClock } from './clock.js';
import { JoinCodes } from './codes.js';
import { Parting } from './connection.js';
import { Door } from './door.js';
import { guard } from './guard.js';
import { dropStationKey, makeStationKey, readStationKey } from './keys.js';
import { LinkStore, phoneIdOf } from './links.js';
import { JoinRequests } from './requests.js';
import { remoteLinkRoutes, type Operator } from './routes.js';
import type { RemoteLocalAccess, RemoteRelay, RemoteStation, RemoteStationOptions } from './types.js';
import { viewOf } from './view.js';
import { Visits } from './visits.js';

const TICK_MS = 1000, NEWS_MS = 250;
/** How often the cloud is asked what may have changed there. It answers from memory most of the time. */
const LEARN_MS = 10 * 60_000;
/** Saying goodbye, the time phones have to read it, and closing: never longer than this. */
const TOLD_MS = 500, READ_MS = 300, CLOSE_MS = 1000;
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
/** Goes on after this time, done or not. */
async function within(ms: number, work: Promise<unknown>) {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

/** Shared remote links: phones that control this station from a browser. */
export async function createRemoteLinks(options: RemoteStationOptions): Promise<RemoteStation> {
  const { directory, desk, direct, cloud, reach, station, logo, ready, used, allowed, assertPlan, now = Date.now, clock = stationClock } = options;
  /** The key, and the ways in that were made with it. Null when there is no key to use. */
  let way: { key: StationKey; relay: RemoteRelay; local: RemoteLocalAccess | null } | null = null;
  let started = false, closed = false, wanted = false, email: boolean | null = null, learnedAt = -Infinity;
  let states = '';

  // ── Telling the windows ───────────────────────────────────────────────────
  let newsTimer: NodeJS.Timeout | undefined, newsAt = -Infinity;
  const tell = guard('telling the windows', () => { clearTimeout(newsTimer); newsTimer = undefined; newsAt = clock(); options.changed(); });
  const news = (now = false) => {
    if (closed) return;
    const wait = newsAt + NEWS_MS - clock();
    if (now || wait <= 0) tell(); else newsTimer ??= setTimeout(tell, wait).unref();
  };

  const links = new LinkStore({ directory, now, allowed, assertPlan, news }), requests = new JoinRequests(clock, now), codes = new JoinCodes(clock), parting = new Parting(clock);
  const relay = () => way?.relay ?? null, key = () => way?.key ?? null;
  const visits: Visits = new Visits({ desk, direct, station, logo, ready, used, links, parting, clock, relay, news: () => news(), meet: (pipe, visit, n) => door.meetDirect(pipe, visit, n) });
  const door = new Door({ key, links, requests, codes, visits, parting, cloud, station, logo, assertPlan, clock, email: () => email, offline: () => way?.relay.service.issue === 'internet', news });
  const keyFile = path.join(directory, 'station-key.json');

  /** Whether codes can be emailed, and whether phones have to be allowed again. */
  const learn = guard('asking the cloud', async () => {
    if (!way) return;
    learnedAt = clock();
    const pass = await cloud.pass(way.key.route).catch(() => null);
    if (!pass) return;
    if (pass.email !== email) { email = pass.email; news(); }
    if ((pass.askAgainBefore ?? 0) !== links.askAgainBefore) { links.askAgainBefore = pass.askAgainBefore ?? 0; await done(); }
  });
  /** Connected for as long as someone may open a link. */
  function sync() {
    const on = started && !closed && links.wanted;
    if (!way || on === wanted) return;
    const { relay, local } = way; wanted = on;
    guard('the relay', () => relay.want(on))(); guard('this computer’s own address', () => local?.want(on))();
    if (on) learn();
  }
  /** After every change to a link, also when only its time was up. */
  function review() { states = links.links.map(link => links.state(link)).join(); visits.review(); door.joining.review(); sync(); news(); }
  async function done() { review(); await links.save(); }

  /** Opening the key and replacing it, one after another. */
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>) => { const mine = turn.then(run); turn = mine.catch(() => {}); return mine; };
  function connect(key: StationKey) {
    if (closed) return;
    const wiring = { key, accept: door.accept }, relay = options.relay(wiring), local = options.local(wiring);
    links.station = key.route; wanted = false; way = { key, relay, local };
    relay.subscribe(guard('news from the relay', () => { if (relay.service.state === 'on' && email === null) learn(); news(); }));
    local?.subscribe(guard('news about this computer’s own address', () => news()));
    sync();
  }
  /** Never throws: without its files the station starts all the same, and says so in the dialog. */
  async function open() {
    await links.load();
    if (way || links.unread) return;
    try {
      const found = await readStationKey(keyFile), any = links.links.length > 0;
      // A key that these links weren't made with is no better than none.
      const key = found && !(any && links.station !== found.route) ? found : any ? null : await makeStationKey(keyFile);
      if (key) connect(key); else if (links.turnOff()) await done();
    } catch (error) { console.error('[remote] The key for remote links can’t be read or saved now:', (error as NodeJS.ErrnoException).code ?? error); }
  }
  /** All links end, and none of the old addresses will ever work again. */
  const startAgain = (reason: 'released' | 'ended') => inTurn(async () => {
    for (const { id } of links.links) requests.drop(id);
    links.clear();
    const told = visits.endAll(reason); door.endAll(reason);
    // First of all nothing of it may come back, also when Lumen is closed or the disk is full in the middle of this.
    await Promise.allSettled([dropStationKey(keyFile), links.save()]);
    await within(TOLD_MS, told); await pause(READ_MS); parting.close();
    const old = way; way = null; email = null;
    await within(CLOSE_MS, Promise.allSettled([old?.relay.close(), old?.local?.close()]));
    try { connect(await makeStationKey(keyFile)); }
    finally { await done(); }
  });
  const needed = () => {
    if (!way) throw new ProductionError(503, links.links.length ? 'This computer’s key for links is damaged. Start again with a new one first.' : 'Links can’t be made while Lumen can’t save them. Check that this computer has free space.');
  };
  const nudge = guard('the relay', () => way?.relay.nudge());

  const operator: Operator = {
    async view() { await turn; return viewOf({ way, links, requests, visits, desk, reach, ready, email }); },
    async create(input, userId) { await inTurn(open); needed(); await links.create(input, userId); review(); nudge(); },
    async change(id, change, userId) {
      const link = links.get(id), before = links.state(link);
      if (change.on) needed();
      links.change(link, change, userId);
      if (change.quiet === false) requests.calm(id);
      await done();
      if (before !== 'on' && links.state(link) === 'on') nudge();
    },
    async replace(id, phones) { links.replace(links.get(id), phones); requests.drop(id); await done(); },
    async delete(id) { links.delete(links.get(id)); requests.drop(id); await done(); },
    async removePhone(id, phone) {
      const link = links.get(id), known = link.phones.find(known => phoneIdOf(known) === phone);
      if (!known) throw new ProductionError(404, 'This phone isn’t there any more.');
      links.remove(link, known); await done();
    },
    async answer(request, allow) { door.joining.answer(request, allow); news(); if (allow) await links.save(); },
    async check() { await inTurn(open); nudge(); learn(); await reach.check(); },
    newKey: () => startAgain('ended'),
    async setUpLocal() {
      if (!way?.local) throw new ProductionError(404, 'This computer can’t have its own address.');
      assertPlan(); await way.local.setUp(); news();
    },
    certificate: async () => await way?.local?.certificate() ?? null,
  };

  await inTurn(open);
  let blocked = reach.issue;
  const everySecond = [
    guard('phones', () => visits.tick()), guard('the door', () => door.tick()), guard('last messages', () => parting.tick()),
    guard('the links', () => { if (links.links.map(link => links.state(link)).join() !== states) review(); else sync(); if (wanted && clock() - learnedAt >= LEARN_MS) learn(); }),
    // Someone answered macOS, or changed it in System Settings while the dialog is open.
    guard('the network', () => { if (reach.issue !== blocked) { blocked = reach.issue; news(); } }),
  ];
  const ticker = setInterval(() => { for (const run of everySecond) run(); }, TICK_MS).unref();
  let holds = '';
  const unsubscribe = desk.subscribe(guard('news from the desk', () => {
    visits.changed();
    // The dialog shows who has which area.
    const now = [...desk.sections()].flatMap(([name, { v, d }]) => name.startsWith('hold:') && d ? v : []).join();
    if (now !== holds) { holds = now; news(); }
  }));

  return {
    router: remoteLinkRoutes(operator),
    start() { started = true; sync(); },
    nudge,
    async released(reason) {
      try { if (reason === 'release') await startAgain('released'); else if (links.turnOff()) await done(); }
      catch (error) { console.error('[remote] While ending the links:', (error as NodeJS.ErrnoException).code ?? error); }
    },
    async close() {
      closed = true; clearInterval(ticker); clearTimeout(newsTimer); unsubscribe(); visits.close(); door.close(); parting.close();
      await within(CLOSE_MS, Promise.allSettled([way?.relay.close(), way?.local?.close(), links.close()]));
    },
  };
}
