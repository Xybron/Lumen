import { Lane } from './lane';
import type { Line } from './line';
import type { Times } from './times';

/** What the lanes decide, for someone else to do. */
export interface LaneWays {
  /** Say hello there. `carry`: nothing else works, so state comes there from now on. */
  hello(line: Line, carry: boolean): void;
  /** Ask for state there from now on. */
  use(line: Line): void;
  /** Nothing more may come from another line. What still waits for an answer has to be asked here. */
  moved(line: Line): void;
  ping(line: Line, at: number): void;
  /** Open one more socket beside the one there is. False when one is on its way already. */
  another(): boolean;
  changed(): void;
}
/** How often everything here is looked at. */
const TICK = 100;

/** Which connection carries what. The station sends state on exactly one, `source`. Taps go to `carrier`, which is the
 * same one except for the moment in which state moves from a connection that works to a better one. The station never
 * moves anything by itself, so everything about changing over is decided here. */
export class Lanes {
  private lanes: Lane[] = [];
  private source: Lane | null = null;
  private carrier: Lane | null = null;
  private shifted = 0; private spared = -Infinity; private looked = 0;
  /** When the question went out that made someone doubt a connection. One that answered it is alive, however slow it is. */
  private doubted = -Infinity;
  private resting = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly ways: LaneWays, private readonly times: Times) {}

  /** Where the station listens to this phone, let in or not. */
  get line() { return this.carrier?.line ?? null; }
  /** The same, once it let the phone in there. */
  get open() { return this.carrier?.in ? this.carrier.line : null; }
  /** What is on the phone is what the station shows now, and it answers. */
  get on() { return !this.resting && !!this.carrier && this.carrier.in && this.carrier.sure && this.carrier.fresh; }
  /** The socket to the relay or to the computer's own address, if it works, whether or not it carries anything. */
  get socket() { return this.lanes.find(lane => !lane.direct && lane.works)?.line ?? null; }
  /** That one answered since there last was a reason to ask, so it isn't only thought to work. */
  get answered() { return this.lanes.some(lane => !lane.direct && this.proven(lane)); }
  /** There is one that wasn't given up. Whoever looks after it opens the next one when it is time. */
  get holds() { return this.lanes.some(lane => !lane.direct && lane.in && lane.alarm < 2); }
  /** The direct connection answers, still has a moment to answer, or doesn't. Null without one. */
  get direct() {
    const lane = this.lanes.find(({ direct, in: inside }) => inside && direct);
    return !lane ? null : lane.alarm === 2 ? 'silent' : lane.sure ? 'fine' : 'asked';
  }
  /** Every one the phone was let in on. */
  get all() { return this.lanes.filter(lane => lane.in).map(lane => lane.line); }
  /** Another one that works, besides these. */
  other(than: ReadonlySet<Line>) { return this.lanes.find(lane => !than.has(lane.line) && lane.works)?.line ?? null; }
  /** State comes from there. */
  carries(line: Line) { return this.source?.line === line; }

  /** The handshake is done there. */
  ready(line: Line) {
    const same = this.lanes.filter(lane => lane.line.path === line.path);
    // A second socket is opened when there is a reason to doubt the first. If that one answered after all, it stays, for this
    // one would be just as slow. If not, it is gone: getting here took this one several ways there and back.
    if (same.some(lane => this.proven(lane))) { this.spared = Date.now(); line.close(); return; }
    // The station closes the older one on this path, so what that one carried has to come along.
    const carry = !this.carrier?.works || same.includes(this.carrier), lane = new Lane(line, this.times);
    this.lanes.push(lane);
    if (!this.resting) this.timer ??= setInterval(() => this.look(), TICK);
    if (carry) this.source = this.carrier = lane;
    this.ways.hello(line, carry);
    // At the door the older one is of no more use. One that was let in stays until this one is.
    for (const old of same) if (!old.in) old.line.close();
    this.ways.changed();
  }
  /** The station let this phone in there. */
  welcome(line: Line) {
    const lane = this.of(line);
    if (!lane) return;
    lane.in = true;
    // The station keeps the newest on each path and closes the older one.
    for (const old of this.lanes.filter(other => other !== lane && other.line.path === line.path)) old.line.close();
    // A socket that just brought this is no reason to hurry. Nobody uses a direct connection before it answers.
    this.ping(lane, lane.direct);
    if (lane === this.carrier) this.ways.moved(line);
    else this.improve(lane);
    this.ways.changed();
  }
  /** Whether state from there counts. */
  state(line: Line) {
    if (!this.source || this.source.line !== line) return false;
    this.source.fresh = true; this.settle();
    return true;
  }
  /** Anything at all came from there. */
  heard(line: Line) { const lane = this.of(line); if (lane) lane.heard = Date.now(); }
  pong(line: Line, at: number) {
    const lane = this.of(line);
    if (lane?.answer(at, !this.carrier?.works)) { this.settle(); this.improve(lane); this.ways.changed(); }
  }
  ended(line: Line) {
    const lane = this.of(line);
    if (!lane) return;
    this.lanes = this.lanes.filter(other => other !== lane);
    if (lane === this.carrier && lane === this.source) {
      this.source = this.carrier = null;
      const next = this.best();
      if (next) this.move(next);
    } else if (lane === this.carrier) this.carrier = this.source;
    else if (lane === this.source) this.keep();
    if (this.open) this.ways.moved(this.open);
    if (!this.lanes.length) this.stop();
    this.ways.changed();
  }

  /** A tap has no answer yet. It needs another connection to go out on, now rather than when this one is given up. */
  slow() {
    if (!this.carrier) return;
    this.ping(this.carrier, true);
    if (!this.other(new Set([this.carrier.line]))) this.spare(this.carrier);
  }
  /** Every connection is asked for an answer. */
  ask() { this.doubted = Date.now(); for (const lane of this.lanes) this.ping(lane, true); }
  /** Nobody looks. Phones stop timers then, so what they would say means nothing. */
  rest() { this.resting = true; this.stop(); for (const lane of this.lanes) lane.rest(); this.ways.changed(); }
  /** Someone is back. A connection can look open and be long dead, so none counts before it answers. */
  wake() {
    this.resting = false;
    for (const lane of this.lanes) lane.wake();
    if (this.lanes.length) this.timer ??= setInterval(() => this.look(), TICK);
    this.ask(); this.ways.changed();
  }
  close() { this.stop(); this.source = this.carrier = null; for (const { line } of this.lanes.splice(0)) line.close(); }

  private of(line: Line) { return this.lanes.find(lane => lane.line === line); }
  private best() { return this.lanes.filter(lane => lane.works).sort((a, b) => Number(b.direct) - Number(a.direct))[0]; }
  private stop() { clearInterval(this.timer); this.timer = undefined; }
  private proven(lane: Lane) { return lane.sure && lane.answered >= this.doubted; }
  /** One more socket, because this connection doesn't answer. */
  private second(lane: Lane) { if (this.ways.another()) this.doubted = lane.since; }
  private spare(lane: Lane) { if (Date.now() - this.spared >= this.times.spared) this.second(lane); }
  /** This one works. Use it if that is better than what there is. */
  private improve(lane: Lane) {
    if (lane === this.carrier || lane === this.source) return;
    if (this.carrier?.works) { if (lane.direct) this.shift(lane); }
    // The station closed the older socket when the newer one said hello, whatever still comes from it.
    else if (!this.carrier || this.carrier.in || this.carrier.line.path !== lane.line.path) this.move(lane);
  }
  /** Everything goes there now. */
  private move(lane: Lane) {
    this.source = this.carrier = lane; lane.fresh = false;
    this.ways.use(lane.line); this.ping(lane, true); this.ways.moved(lane.line);
  }
  /** State goes there first, and taps follow when it arrives, so there is no moment without a connection. */
  private shift(lane: Lane) { this.source = lane; lane.fresh = false; this.shifted = Date.now(); this.ways.use(lane.line); }
  private settle() { if (this.source?.fresh && this.source.sure) this.carrier = this.source; }
  /** State stays where taps go. */
  private keep() { this.source = this.carrier; if (this.open) this.ways.use(this.open); }
  private ping(lane: Lane, soon = false) {
    const at = lane.in && !this.resting ? lane.ask(soon) : null;
    if (at !== null) this.ways.ping(lane.line, at);
  }
  private look() {
    const now = Date.now(), { times } = this;
    // The phone's clock was put back. Until it caught up, nothing would ever seem late.
    if (now < this.looked) this.wake();
    this.looked = now;
    for (const lane of this.lanes.filter(({ in: inside }) => inside)) {
      const { waited, direct } = lane, late = lane.soon && waited >= times.answerSoon;
      if (lane.alarm < 2 && (waited >= times.answer || late && (lane === this.carrier || direct) && this.best())) { lane.alarm = 2; this.doubt(lane); }
      else if (lane.alarm < 1 && late && (lane === this.carrier || !direct)) { lane.alarm = 1; this.spare(lane); }
      const due = direct ? now - lane.pinged >= times.ping : lane === this.carrier && !lane.asked && now - lane.heard >= times.silence;
      if (due) this.ping(lane);
    }
    if (this.source && this.source !== this.carrier && now - this.shifted >= times.answerSoon) this.doubt(this.source);
  }
  /** No answer. One that is only slow comes back by itself. */
  private doubt(lane: Lane) {
    lane.doubt();
    if (lane === this.carrier) { const next = this.best(); if (next) this.move(next); else this.second(lane); }
    else if (lane === this.source) this.keep();
    // Nothing goes there, so nothing is lost with it, and a new one is quicker than waiting.
    else if (!lane.direct) lane.line.close();
    this.ways.changed();
  }
}
