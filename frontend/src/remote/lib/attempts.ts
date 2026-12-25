import type { Times } from './times';

export type Via = 'any' | 'internet';
/** What this phone keeps from one page to the next: the way that worked today, and when the station was last asked for one. */
export interface Remembered { via: Via; asked: number }
export interface AttemptWays {
  start(n: number, via: Via): void;
  /** Look for a way again without starting over. */
  restart(n: number): void;
  /** Throw this one away, whole. */
  drop(n: number): void;
  changed(): void;
}
/** One that held for so long is worth making again at once. */
const STEADY = 10_000;
/** The station gives up one that is away for 30 seconds and then ignores calls to repair it. Browsers notice late. */
const GONE = 5000;
/** The station answered so short ago that it can be asked for another connection. */
const RECENT = 5000;
/** Between repairs nobody asked for. The station takes 30 calls in 10 minutes from one phone. */
const REPAIRS = 30_000;

/** When a direct connection is tried, tried another way, repaired, and thrown away. `any` tries every address at once.
 * `internet` leaves out the local ones, for phones and networks where touching those breaks the whole connection. */
export class Attempts {
  /** Numbers this page's connections. A new one replaces the one before it. */
  n = 0;
  via: Via = 'any';
  /** asking: for an offer. trying: the answer went out. on: connected. broken: it was, and has to be repaired. */
  state: 'idle' | 'asking' | 'trying' | 'on' | 'broken' = 'idle';
  /** Every way failed, and none has worked since. */
  failed = false;
  private first: Via = 'any';
  private engine = false;
  private relay = false;
  private hidden = false;
  private round = 0;
  /** When it was last looked after without anyone asking for it. */
  private repaired = -Infinity;
  /** The station's last offer, and the last time one was asked for only to see whether it answers. */
  private heardAt = -Infinity; private renewedAt = -Infinity;
  /** Since when it is on, or broken. */
  private since = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** What comes next once the timer is over, or as soon as it can. `late`: it was time, and it couldn't. */
  private due: (() => void) | null = null;
  private late = false;
  /** `only`: at the computer's own address there is no other way. */
  constructor(private readonly kept: () => Remembered, private readonly only: boolean, private readonly ways: AttemptWays, private readonly times: Times) {}

  /** The station can be asked for something now, and someone would see it. */
  get can() { return this.engine && this.relay && !this.hidden; }
  /** engine: the phone is in and Studio's engine runs. relay: the station can be asked for a connection. */
  set({ engine = this.engine, relay = this.relay, hidden = this.hidden }: { engine?: boolean; relay?: boolean; hidden?: boolean }) {
    const could = this.can;
    Object.assign(this, { engine, relay, hidden });
    if (!engine) { if (this.state !== 'idle' || this.due) this.reset(); return; }
    if (this.can && !could) { if (this.due) { if (this.late) this.run(); } else if (this.state === 'idle') this.begin(); }
  }
  /** The station is asked over another connection from now on. The question may be lost with the one before. */
  elsewhere() { if (this.state === 'asking') this.over(); }
  /** An offer came. After a repair it says that the station still has this connection. False when nobody needs it: this one
   * was given up, or it only had to show that the station answers. */
  offered(n: number) {
    if (n !== this.n || this.state === 'idle') return false;
    this.heardAt = Date.now();
    if (this.state === 'broken') this.after(this.times.restart, () => this.over());
    else if (this.heardAt - this.renewedAt < this.times.rtcGap) { this.over(); return false; }
    return true;
  }
  /** The answer to the first offer went out. */
  answered(n: number) { if (n === this.n && this.state === 'asking') { this.state = 'trying'; this.after(this.times.connect, () => this.lose()); } }
  connected(n: number) {
    if (n !== this.n || this.state === 'idle' || this.state === 'on') return;
    this.clear(); this.state = 'on'; this.since = Date.now(); this.failed = false;
    this.first = this.kept().via = this.via; this.ways.changed();
  }
  /** The browser gave up on it, or its socket was closed. */
  broke(n: number) {
    if (n !== this.n || this.state === 'idle' || this.state === 'broken') return;
    if (!this.steady) { this.lose(); return; }
    this.state = 'broken'; this.since = Date.now(); this.round = 0; this.soon(() => this.repair()); this.ways.changed();
  }
  /** It ended at the other side: the station says so, or its channel closed. */
  off(n: number) {
    if (n !== this.n || this.state === 'idle') return;
    // The first time Studio's engine may only just have started. After that nobody should be told that something is on its way.
    if (this.steady) { this.round = 0; this.over(); } else { this.failed ||= this.round > 0; this.pause(); }
  }
  /** Connected, and yet nothing comes. Only while the station can be asked: what is lost then can't be made again. */
  nudge(always = false) {
    const now = Date.now();
    if (this.state !== 'on' || !this.can || this.wait() || !always && now - this.repaired < REPAIRS) return;
    this.repaired = now; this.call(() => this.ways.restart(this.n));
  }
  /** Pictures stand still, but taps may still go this way. So it goes only when the station answers, which without anyone
   * noticing may be out of reach over the relay by now: then nothing would come in its place. */
  renew() {
    if (this.state !== 'on' || !this.can) return;
    if (Date.now() - this.heardAt < RECENT) this.over(); else if (!this.wait()) { this.renewedAt = Date.now(); this.call(() => this.ways.restart(this.n)); }
  }
  /** The phone is on another network, or was away. What didn't work before may work now. `dead`: what there is doesn't answer. */
  moved(dead = false) {
    this.first = 'any'; this.round = 0;
    if (this.state === 'on' && !dead) this.nudge(true);
    else if (this.state === 'broken' ? dead : this.state !== 'idle' || this.due) this.over();
  }
  /** Someone asks for it, now. */
  retry() { if (!this.engine) return; this.round = 0; this.failed = false; if (this.state !== 'on') this.over(); }
  close() { this.clear(); this.engine = false; }

  private get steady() { return this.state === 'broken' || this.state === 'on' && Date.now() - this.since >= STEADY; }
  /** How long until the station listens again. It counts what every page of this phone asked for, also the one before a reload. */
  private wait() { const since = Date.now() - this.kept().asked; return since < 0 ? 0 : Math.max(0, this.times.rtcGap - since); }
  private call(run: () => void) { this.kept().asked = Date.now(); run(); }
  private clear() { clearTimeout(this.timer); this.due = null; this.late = false; }
  private after(ms: number, run: () => void) { this.clear(); this.timer = setTimeout(run, ms); }
  /** When it can, and not sooner than the station listens. */
  private soon(run: () => void, ms = 0) {
    this.after(Math.max(ms, this.wait()), () => { this.late = true; if (this.can) this.run(); }); this.due = run;
  }
  private run() { const { due } = this; if (due && this.wait()) this.soon(due); else if (due) { this.clear(); due(); } }
  private begin() {
    if (!this.can || this.wait()) { this.soon(() => this.begin()); return; }
    if (!this.n++) this.first = this.via = this.kept().via;
    this.state = 'asking';
    this.after(this.times.offer, () => this.lose());
    this.call(() => this.ways.start(this.n, this.via)); this.ways.changed();
  }
  /** Without an offer soon, the station doesn't have it any more. */
  private repair() {
    if (Date.now() - this.since > GONE) { this.over(); return; }
    this.after(this.times.rtcGap, () => this.over()); this.call(() => this.ways.restart(this.n));
  }
  /** Goes on with the other way, and after both with a pause. */
  private lose() {
    const both = this.only || this.via !== this.first;
    this.throwAway();
    if (both) { this.failed = true; this.pause(); } else { this.via = this.first === 'any' ? 'internet' : 'any'; this.soon(() => this.begin()); this.ways.changed(); }
  }
  private pause() {
    this.throwAway(); this.via = this.first;
    this.soon(() => this.begin(), this.times.rtcRetry[Math.min(this.round++, this.times.rtcRetry.length - 1)]); this.ways.changed();
  }
  /** Starts again from the first way. */
  private over() { this.throwAway(); this.via = this.first; this.begin(); }
  private throwAway() { this.clear(); if (this.state !== 'idle') { this.state = 'idle'; this.ways.drop(this.n); } }
  private reset() { this.throwAway(); this.via = this.first; this.round = 0; this.failed = false; this.ways.changed(); }
}
