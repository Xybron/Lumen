/** An answer that took longer says too little about the time. */
const TRIP = 3000;
/** A station whose clock is further off than this was started again. */
const SAME = 10_000;

/** The station's clock as far as this phone knows it: a running count of milliseconds, not the time of day. */
export class StationTime {
  /** False until an answer came since the last start(). Before that a tap could carry a wrong time. */
  known = false;
  private offset: number | null = null;
  private shortest = Infinity;
  private since = 0;
  private last = 0;
  /** Measures again: phones stop their clocks while they sleep. `keep` when what was learned is still good meanwhile. */
  start(keep = false) { this.shortest = Infinity; this.since = Date.now(); this.known &&= keep; }
  /** False when this isn't the run of the station that this phone knew. */
  welcome(clock: number) {
    const same = this.offset !== null && Math.abs(clock - Date.now() - this.offset) < SAME;
    if (!same) { this.offset = null; this.known = false; this.last = 0; }
    return same;
  }
  /** `at` is when the ping went out. The shortest way there and back tells the time best. */
  pong(at: number, clock: number) {
    const now = Date.now(), trip = now - at;
    if (at < this.since || trip < 0 || trip > TRIP) return;
    if (trip <= this.shortest) { this.shortest = trip; this.offset = clock + trip / 2 - now; }
    this.known = true;
  }
  /** The station's time now, to count down with. Null until it is known. */
  now() { return this.offset === null ? null : Date.now() + this.offset; }
  /** The time of a tap made now. It rises with every tap, whatever the phone's own clock does. */
  tap() { return this.last = Math.max(this.last + 1, Math.round(Date.now() + this.offset!)); }
}
