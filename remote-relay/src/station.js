import { DurableObject } from 'cloudflare:workers';
import { RelayFrame, checkRelayChallenge, decodeRelayFrame, encodeRelayFrame, toBase64Url } from '../../shared/remote-link.js';
import { passEnds } from './pass.js';
import { STUN, dayOf, limitOf, makeSet, nextDay, takeBack, turnReady } from './turn.js';

// One object for each station. It introduces phones to the station and carries their sealed messages
// both ways without being able to read them.
//
// Cloudflare puts a quiet object to sleep after about ten seconds and keeps its sockets open. Everything in
// memory is gone then. So what must last is written on the socket it belongs to (its attachment), and the
// storage holds only what must outlive a connection: that a station proved itself here once, and the TURN
// passwords that still have to be taken back. No message, address, route or name is ever stored.
//
// Nothing here waits in a timer, because a timer keeps the object awake, and paid for. One alarm in the
// storage does it, and only while there is something to wait for.

/** What the other ends read. README.md explains them, and the station's and the page's code have the same list. */
const LEFT = 4001, ENDED = 4002, REFUSED = 4003, REPLACED = 4004, OTHER = 4005, FAST = 4008, BIG = 4009, FULL = 4010;
const DONE = 1000, SILENT = 1001, BROKEN = 1011, OPEN = 1;

const PHONE_BYTES = 64 * 1024, STATION_BYTES = 128 * 1024, UNPROVEN_BYTES = 2048;
/** A phone is a stranger until the station lets it in. Strangers have their own places and little room, so
 * someone who knows an address can't crowd out the team. */
const STRANGERS = 24, STRANGER_FRAMES = 20, STRANGER_BYTES = 16 * 1024, PHONES = 40;
/** A healthy phone answers up to 250 times in ten seconds while someone drags a slider. */
const FRAMES = 600, WINDOW = 10_000;
/** More than all phones together can have on the way when they are sent away. */
const LATE = 10_000;
const UNPROVEN = 3, HOUR = 3_600_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** proof: time to prove the key. answer: time for an older connection to show it's alive. station: it pings every 10 s,
 * so after 25 s of nothing it is gone, though its socket looks open for much longer. phone: a hidden page pings
 * every 20 s, and phones slow that down. sweep: how often to look. gone: how long TURN passwords outlive the
 * station's connection. again: when taking one back failed. */
export const TIMES = { proof: 10_000, answer: 3_000, station: 25_000, phone: 90_000, sweep: 60_000, gone: HOUR, again: 600_000 };

/** @typedef {{ kind: 'station', id: string, at: number, state: 'new' | 'checking' | 'waiting' | 'on' | 'gone', route: string, host: string, until: number, nonce: string, boot: string, asked: number }} StationNote */
/** @typedef {{ kind: 'phone', n: number, at: number, on: string, in: boolean, frames: number, bytes: number }} PhoneNote `on` is the station connection it was introduced to. */
/** @typedef {{ ws: WebSocket, about: StationNote }} StationSocket */
/** @typedef {{ ws: WebSocket, about: PhoneNote }} PhoneSocket */
/** @typedef {{ who: string, boot: string, username: string, until: number, turn: unknown[], over?: boolean, end?: number }} TurnSet `end` is when to take it back. */

const token = (length = 9) => toBase64Url(crypto.getRandomValues(new Uint8Array(length)));
/** @param {WebSocket} ws @param {Partial<StationNote> | Partial<PhoneNote>} change */
const note = (ws, change) => ws.serializeAttachment({ ...ws.deserializeAttachment(), ...change });
/** A socket can end between two lines. Its close event follows, so nothing else has to happen here.
 * @param {WebSocket} ws @param {string | ArrayBuffer | Uint8Array} data */
const give = (ws, data) => { try { ws.send(/** @type {BufferSource | string} */ (data)); } catch { /* Gone. */ } };
/** @param {WebSocket} ws @param {unknown} message */
const say = (ws, message) => give(ws, JSON.stringify(message));
/** @param {WebSocket} ws @param {number} code @param {string} reason */
const end = (ws, code, reason) => { try { ws.close(code, reason); } catch { /* Gone. */ } };
/** @param {string} text */
const read = text => { try { const said = JSON.parse(text); return said && typeof said === 'object' ? said : null; } catch { return null; } };
/** Only where it happened and the kind of error. An error's own words can quote a message. @param {string} where @param {unknown} error */
const failed = (where, error) => console.error('relay object:', where, error instanceof Error ? error.name : 'unknown');

export class Station extends DurableObject {
  /** Tests make these shorter. */
  times = TIMES;
  /** What each socket did lately. It may be lost in sleep: that took ten quiet seconds, and the ping's own time is kept by Cloudflare.
   * @type {Map<string | number, { from: number, count: number, heard: number }>} */
  #lately = new Map();
  /** TURN passwords being asked for right now. @type {Map<string, { over: boolean, answer: Promise<{ turn: unknown[], until: number }> }>} */
  #asking = new Map();
  #planned = true;

  /** @param {DurableObjectState} ctx @param {RelayEnv} env */
  constructor(ctx, env) {
    super(ctx, env);
    // Cloudflare answers these itself, asleep or not, so a quiet connection costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // ── Events ────────────────────────────────────────────────────────────────
  /** Only the Worker can call this, after it checked what can be checked without the object. @param {Request} request */
  async fetch(request) {
    const said = (/** @type {string} */ name) => request.headers.get(`lumen-${name}`) ?? '';
    try {
      const { 0: theirs, 1: ours } = new WebSocketPair();
      if (said('kind') === 'station') this.#greetStation(ours, said('host'), Number(said('until')));
      else if (this.ctx.storage.kv.get('known')) this.#greetPhone(ours);
      else this.#nobody(ours);
      await this.#plan();
      return new Response(null, { status: 101, webSocket: theirs });
    } catch (error) { failed('door', error); return new Response(null, { status: 503 }); }
  }
  /** @param {WebSocket} ws @param {string | ArrayBuffer} message */
  async webSocketMessage(ws, message) {
    if (ws.readyState !== OPEN) return this.#late(ws);
    const about = ws.deserializeAttachment();
    await this.#safely('message', () => about.kind === 'phone' ? this.#fromPhone({ ws, about }, message) : this.#fromStation({ ws, about }, message), ws);
  }
  /** It was sent away and goes on sending. Nothing can cut one connection off, only all of them together. So a flood costs
   * everybody here a second, but it ends, and it doesn't hold up stations that share a process with this one. @param {WebSocket} ws */
  #late(ws) {
    const about = ws.deserializeAttachment();
    // A station that proved its key is no stranger, and after a bad moment in its network a lot can still be on the way.
    if (!about?.boot && this.#count('late') > (about ? LATE : STRANGER_FRAMES)) this.ctx.abort('flood');
  }
  /** @param {WebSocket} ws */
  webSocketClose(ws) { return this.#safely('close', () => this.#over(ws, DONE, '')); }
  /** @param {WebSocket} ws */
  webSocketError(ws) { return this.#safely('error', () => this.#over(ws, DONE, '')); }
  /** Whatever goes wrong ends at most the connection it happened on. @param {string} where @param {() => unknown} run @param {WebSocket} [ws] */
  async #safely(where, run, ws) {
    try { await run(); }
    catch (error) { failed(where, error); if (ws) try { this.#over(ws, BROKEN, 'error'); } catch { end(ws, BROKEN, 'error'); } }
    try { await this.#plan(); } catch (error) { this.#planned = false; failed('plan', error); }
  }
  /** Cloudflare may call this more than once, and calls it again when it fails. */
  async alarm() {
    try {
      const now = Date.now();
      for (const { ws, about } of this.#stations()) if ((about.state === 'new' || about.state === 'checking') && now >= about.at + this.times.proof) end(ws, REFUSED, 'proof');
      const waiting = this.#stations('waiting')[0];
      if (waiting && now >= waiting.about.asked + this.times.answer) this.#decide(waiting);
      // A restart of the object can lose the station's socket without a word.
      if (!this.#station()) this.#changeSets(set => set.end ? set : { ...set, end: now + this.times.gone });
      for (const phone of this.#phones()) if (now - this.#heard(phone) > this.times.phone) this.#dismiss(phone, SILENT, 'silent');
      await this.#takeBack();
    } catch (error) { failed('alarm', error); }
    // Never at once again: whatever goes wrong here must not turn into an alarm that rings all day.
    this.#planned = false;
    await this.#plan(1000);
  }
  /** One alarm for the first thing that has to happen by itself. An alarm that comes too early finds nothing to do and is set again. */
  async #plan(least = 0) {
    if (this.#planned) return;
    this.#planned = true;
    const now = Date.now(), times = [], { proof, answer, sweep } = this.times;
    for (const { about } of this.#stations()) {
      if (about.state === 'new' || about.state === 'checking') times.push(about.at + proof);
      else if (about.state === 'waiting') times.push(about.asked + answer);
      // Also when no phone is here: a station that thinks it is connected tells its operator so.
      else if (about.state === 'on') times.push(about.until);
    }
    if (this.#phones().length) times.push(now + sweep);
    for (const set of this.#sets()) if (set.end) times.push(set.end);
    if (!times.length) return;
    const next = Math.max(now + least, Math.min(...times)), set = await this.ctx.storage.getAlarm();
    if (set === null || set > next) await this.ctx.storage.setAlarm(next);
  }

  // ── Who is here ───────────────────────────────────────────────────────────
  /** Oldest first. @param {string} tag */
  #open(tag) {
    return this.ctx.getWebSockets(tag).filter(ws => ws.readyState === OPEN).map(ws => ({ ws, about: ws.deserializeAttachment() })).sort((a, b) => a.about.at - b.about.at);
  }
  /** @returns {PhoneSocket[]} */
  #phones() { return this.#open('phone'); }
  /** @param {StationNote['state']} [state] @returns {StationSocket[]} */
  #stations(state) { return this.#open('station').filter(({ about }) => !state || about.state === state); }
  /** The station, or null. Checked each time it is needed, because a quiet object has no other moment to notice. @returns {StationSocket | null} */
  #station() {
    const station = this.#stations('on')[0], now = Date.now();
    if (!station) return null;
    if (station.about.until <= now) this.#leave(station, REFUSED, 'expired');
    else if (now - this.#heard(station) > this.times.station) this.#leave(station, SILENT, 'silent');
    else return station;
    // Another one may have been waiting for this place.
    return this.#stations('on')[0] ?? null;
  }
  /** The last sign of life: a message, or a ping that Cloudflare answered. @param {StationSocket | PhoneSocket} socket */
  #heard({ ws, about }) {
    return Math.max(about.at, this.#lately.get(about.kind === 'phone' ? about.n : about.id)?.heard ?? 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
  }
  /** Counts one message. How many came in this window. @param {string | number} key */
  #count(key) {
    const now = Date.now(), last = this.#lately.get(key), seen = last && now - last.from < WINDOW ? last : { from: now, count: 0, heard: now };
    seen.count++; seen.heard = now;
    this.#lately.set(key, seen);
    return seen.count;
  }

  // ── Phones ────────────────────────────────────────────────────────────────
  /** No station ever proved to have this address. A page can't read an HTTP answer to a socket, so it hears it this way, and
   * nothing is kept. The Worker could say it too. But a socket that ends there counts as an error when the phone is gone
   * before it heard, and Cloudflare logs errors beside the address. @param {WebSocket} ws */
  #nobody(ws) { this.ctx.acceptWebSocket(ws); say(ws, { t: 'station', on: false }); end(ws, LEFT, 'unknown'); }
  /** @param {WebSocket} ws */
  #greetPhone(ws) {
    const strangers = this.#phones().filter(({ about }) => !about.in);
    // The newest is more likely to be a person than the oldest, who had time and did nothing with it.
    for (const old of strangers.slice(0, Math.max(0, strangers.length - STRANGERS + 1))) this.#dismiss(old, FULL, 'full');
    let n = 0;
    do [n] = crypto.getRandomValues(new Uint32Array(1)); while (!n || this.ctx.getWebSockets(`phone ${n}`).length);
    this.ctx.acceptWebSocket(ws, ['phone', `phone ${n}`]);
    ws.serializeAttachment(/** @type {PhoneNote} */ ({ kind: 'phone', n, at: Date.now(), on: '', in: false, frames: 0, bytes: 0 }));
    this.#planned = false;
    if (this.#station()) this.#settle(); else say(ws, { t: 'station', on: false });
  }
  /** Phones follow the station. One that was introduced to the last one has to start again from the beginning: the other side
   * of its conversation is gone. That goes for one that said nothing yet, too. Its greeting may be on its way, and the next
   * station's answer to that would look like a stranger's. Those who are waiting hear that a station is there. */
  #settle() {
    const station = this.#stations('on')[0];
    for (const { ws, about } of this.#phones()) {
      if (about.on) { if (about.on !== station?.about.id) { note(ws, { on: '' }); this.#lately.delete(about.n); end(ws, LEFT, 'left'); } }
      else if (station) { note(ws, { on: station.about.id }); say(ws, { t: 'station', on: true }); give(station.ws, encodeRelayFrame(RelayFrame.OPEN, about.n)); }
    }
  }
  /** Ends a phone's connection and tells the station, unless the station ended it. @param {PhoneSocket} phone @param {number} code @param {string} reason */
  #dismiss({ ws, about }, code, reason) {
    const station = about.on && this.#stations('on').find(({ about: { id } }) => id === about.on);
    if (station) give(station.ws, encodeRelayFrame(RelayFrame.CLOSE, about.n));
    note(ws, { on: '' }); this.#lately.delete(about.n);
    end(ws, code, reason);
  }
  /** No waiting anywhere in here: messages must leave in the order they came. @param {PhoneSocket} phone @param {string | ArrayBuffer} message */
  #fromPhone(phone, message) {
    const { ws, about } = phone;
    if (typeof message === 'string') return this.#dismiss(phone, FAST, 'text');
    const size = message.byteLength, count = this.#count(about.n);
    if (size > PHONE_BYTES) return this.#dismiss(phone, BIG, 'big');
    if (about.in ? count > FRAMES : about.frames >= STRANGER_FRAMES) return this.#dismiss(phone, FAST, 'fast');
    if (!about.in) {
      if (about.bytes + size > STRANGER_BYTES) return this.#dismiss(phone, BIG, 'big');
      note(ws, { frames: about.frames + 1, bytes: about.bytes + size });
    }
    const station = this.#station();
    // It spoke before it heard that the station it was talking to is gone.
    if (!about.on || station?.about.id !== about.on) return this.#dismiss(phone, LEFT, 'left');
    give(station.ws, encodeRelayFrame(RelayFrame.DATA, about.n, new Uint8Array(message)));
  }

  // ── The station ───────────────────────────────────────────────────────────
  /** @param {WebSocket} ws @param {string} host @param {number} until When its pass runs out. */
  #greetStation(ws, host, until) {
    const unproven = this.#stations().filter(({ about }) => about.state === 'new' || about.state === 'checking');
    for (const old of unproven.slice(0, Math.max(0, unproven.length - UNPROVEN + 1))) end(old.ws, REPLACED, 'newer');
    const nonce = token(24);
    this.ctx.acceptWebSocket(ws, ['station']);
    ws.serializeAttachment(/** @type {StationNote} */ ({ kind: 'station', id: token(), at: Date.now(), state: 'new', route: this.ctx.id.name ?? '', host, until, nonce, boot: '', asked: 0 }));
    say(ws, { t: 'challenge', nonce });
    this.#planned = false;
  }
  /** Shows that this is the computer whose key the address was made from. A nonce is good for one try.
   * @param {StationSocket} station @param {any} said */
  async #prove({ ws, about }, { publicKey, signature, boot }) {
    note(ws, { state: 'checking', nonce: '' });
    const proven = typeof boot === 'string' && ID.test(boot) && await checkRelayChallenge({ host: about.host, route: about.route, nonce: about.nonce, publicKey, signature });
    if (ws.readyState !== OPEN) return;
    if (!proven) return end(ws, REFUSED, 'proof');
    const old = this.#station(), others = this.#stations('waiting'), now = Date.now();
    note(ws, { state: 'waiting', boot, asked: others[0]?.about.asked ?? now });
    this.#planned = false;
    for (const other of others) this.#turnAway(other, boot);
    if (!old) return this.#arrive(ws);
    // The same start of Lumen came back over another connection. The old one is dead, whatever it looks like.
    if (old.about.boot === boot) return this.#leave(old, REPLACED, 'newer');
    // Another start: this computer after a crash, or a second computer with the same key. Only a second computer
    // answers. The alarm decides if nothing comes.
    give(old.ws, 'ping');
  }
  /** Nothing came from the older connection in time, unless Cloudflare answered its ping without waking us. @param {StationSocket} waiting */
  #decide(waiting) {
    const old = this.#station();
    if (!old) { if (waiting.ws.readyState === OPEN && waiting.ws.deserializeAttachment().state === 'waiting') this.#arrive(waiting.ws); }
    else if (old.about.id === waiting.about.id) return;
    else if (this.#heard(old) >= waiting.about.asked) this.#turnAway(waiting, old.about.boot);
    else this.#leave(old, REPLACED, 'newer');
  }
  /** @param {StationSocket} other @param {string} boot The one that stays. */
  #turnAway(other, boot) {
    note(other.ws, { state: 'gone' });
    if (other.about.boot === boot) end(other.ws, REPLACED, 'newer'); else end(other.ws, OTHER, 'other');
  }
  /** @param {WebSocket} ws */
  #arrive(ws) {
    const { storage } = this.ctx;
    note(ws, { state: 'on' });
    if (!storage.kv.get('known')) storage.kv.put('known', true);
    // TURN passwords belong to one page on a phone each, so they are asked for by name. See #ice().
    say(ws, { t: 'ready', stun: STUN, turn: [], until: Date.now() });
    this.#settle();
    // The same start is back in time. Passwords of an older start belong to nobody any more.
    const { boot } = ws.deserializeAttachment(), now = Date.now();
    this.#changeSets(set => set.boot !== boot ? { ...set, over: true, end: set.end && set.over ? set.end : now } : set.over ? set : { ...set, end: undefined });
  }
  /** @param {StationSocket} station @param {number} code @param {string} reason */
  #leave({ ws, about }, code, reason) {
    note(ws, { state: 'gone' }); this.#lately.delete(about.id);
    end(ws, code, reason);
    const next = this.#stations('waiting')[0], now = Date.now();
    if (next) return this.#arrive(next.ws);
    this.#settle();
    this.#changeSets(set => set.end ? set : { ...set, end: now + this.times.gone });
  }
  /** A socket of any kind is over. @param {WebSocket} ws @param {number} code @param {string} reason */
  #over(ws, code, reason) {
    const about = ws.deserializeAttachment();
    // It was sent away at the door.
    if (!about) return;
    this.#planned = false;
    if (about.kind === 'phone') this.#dismiss({ ws, about }, code, reason);
    else if (about.state === 'on') this.#leave({ ws, about }, code, reason);
    else { this.#lately.delete(about.id); end(ws, code, reason); }
  }
  /** @param {StationSocket} station @param {string | ArrayBuffer} message */
  async #fromStation(station, message) {
    const { ws, about } = station, size = typeof message === 'string' ? message.length : message.byteLength;
    if (about.state !== 'on') {
      // Any activated computer can get a pass for this address, so without the proof it is as much a stranger as a phone.
      if (size > UNPROVEN_BYTES) return end(ws, BIG, 'big');
      if (this.#count(about.id) > STRANGER_FRAMES) return end(ws, FAST, 'fast');
      const said = typeof message === 'string' ? read(message) : null;
      if (about.state === 'new' && said?.t === 'proof') await this.#prove(station, said);
      return;
    }
    if (about.until <= Date.now()) return this.#leave(station, REFUSED, 'expired');
    if (size > STATION_BYTES) return this.#leave(station, BIG, 'big');
    this.#count(about.id);
    // It is alive, so whoever wanted its place is another computer.
    if (this.ctx.getWebSockets('station').length > 1) for (const other of this.#stations('waiting')) this.#turnAway(other, about.boot);
    if (typeof message !== 'string') return this.#toPhone(message);
    const said = read(message);
    if (said?.t === 'in') this.#letIn(said.phone);
    else if (said?.t === 'pass') await this.#renew(ws, said.pass);
    else if (said?.t === 'ice') await this.#ice(ws, said.for ?? 'engine');
    else if (said?.t === 'ice-end') await this.#iceEnd(said.for);
  }
  /** @param {ArrayBuffer} message */
  #toPhone(message) {
    const frame = decodeRelayFrame(message), ws = frame && this.#phone(frame.phone);
    if (!ws) return;
    if (frame.kind === RelayFrame.DATA) give(ws, frame.payload);
    else if (frame.kind === RelayFrame.CLOSE) { note(ws, { on: '' }); this.#lately.delete(frame.phone); end(ws, ENDED, 'ended'); }
  }
  /** It may just have gone. @param {unknown} n */
  #phone(n) { return typeof n !== 'number' ? undefined : this.ctx.getWebSockets(`phone ${n}`).find(ws => ws.readyState === OPEN); }
  /** The station knows this phone now, or asks its operator about it. @param {unknown} n */
  #letIn(n) {
    const ws = this.#phone(n), about = ws?.deserializeAttachment();
    if (!ws || about.in) return;
    if (this.#phones().filter(phone => phone.about.in).length >= PHONES) return this.#dismiss({ ws, about }, FULL, 'full');
    note(ws, { in: true });
  }
  /** A pass that isn't good changes nothing: the connection keeps the time it has. @param {WebSocket} ws @param {unknown} pass */
  async #renew(ws, pass) {
    const until = await passEnds(pass, ws.deserializeAttachment().route, this.env.PASS_KEYS);
    if (ws.readyState === OPEN && until > ws.deserializeAttachment().until) note(ws, { until });
  }

  // ── TURN ──────────────────────────────────────────────────────────────────
  /** @returns {TurnSet[]} */
  #sets() { return this.ctx.storage.kv.get('sets') ?? []; }
  /** Read and written in one go, so two events can't undo each other's work. @param {(set: TurnSet) => TurnSet | null} change @param {TurnSet} [added] */
  #changeSets(change, added) {
    const sets = this.#sets(), now = Date.now();
    if (!sets.length && !added) return;
    const kept = [...sets.map(change), added].filter(set => set && set.until > now);
    if (kept.length) this.ctx.storage.kv.put('sets', kept); else this.ctx.storage.kv.delete('sets');
    this.#planned = false;
  }
  /** `who` is one page on a phone, or the engine. Each gets its own password. @param {WebSocket} ws @param {unknown} who */
  async #ice(ws, who) {
    if (typeof who !== 'string' || !ID.test(who)) return;
    const { route, boot } = ws.deserializeAttachment();
    let asking = this.#asking.get(who);
    if (!asking) {
      asking = { over: false, answer: Promise.resolve({ turn: [], until: 0 }) };
      this.#asking.set(who, asking);
      asking.answer = this.#offer(who, boot, route, asking).finally(() => this.#asking.delete(who));
    }
    const answer = await asking.answer;
    if (ws.readyState === OPEN) say(ws, { t: 'ice', for: who, stun: STUN, ...answer });
  }
  /** Without TURN the answer is an empty list and the time to ask again. Nothing depends on it.
   * @param {string} who @param {string} boot @param {string} route @param {{ over: boolean }} asking */
  async #offer(who, boot, route, asking) {
    const now = Date.now(), { kv } = this.ctx.storage, none = (/** @type {number} */ until) => ({ turn: [], until });
    if (!turnReady(this.env)) return none(now + 6 * HOUR);
    const kept = this.#sets().find(set => set.who === who && set.boot === boot && !set.over && set.until - now > 2 * HOUR);
    if (kept) return { turn: kept.turn, until: kept.until };
    const day = dayOf(now), used = kv.get('turn'), count = used?.day === day ? used.count : 0;
    if (count >= limitOf(this.env.TURN_DAILY)) return none(nextDay(now));
    kv.put('turn', { day, count: count + 1 });
    try {
      if (!await this.env.BUDGET.getByName('everyone').take()) return none(nextDay(now));
      const label = toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`lumen-remote turn\n${route}`))).slice(0, 12));
      const made = await makeSet(this.env, label);
      if (!made) return none(Date.now() + 300_000);
      // It may have been given up while Cloudflare was answering.
      const { username, until, turn } = made, station = this.#stations('on')[0];
      this.#changeSets(set => set, { who, boot, username, until, turn, ...asking.over || station && station.about.boot !== boot ? { over: true, end: Date.now() } : station ? {} : { end: Date.now() + this.times.gone } });
      return asking.over ? none(Date.now()) : { turn, until };
    } catch (error) { failed('turn', error); return none(Date.now() + 300_000); }
  }
  /** @param {unknown} who */
  async #iceEnd(who) {
    const asking = this.#asking.get(/** @type {string} */ (who)), now = Date.now();
    if (asking) asking.over = true;
    this.#changeSets(set => set.who === who && !set.over ? { ...set, over: true, end: now } : set);
    await this.#takeBack();
  }
  async #takeBack() {
    const now = Date.now(), due = this.#sets().filter(set => set.end && set.end <= now);
    if (!due.length) return;
    const back = new Set((await Promise.all(due.map(async ({ username }) => await takeBack(this.env, username) ? username : null))));
    this.#changeSets(set => back.has(set.username) ? null : set.end && set.end <= now ? { ...set, end: Date.now() + this.times.again } : set);
  }
}
