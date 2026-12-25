import type { Line } from './line';
import type { Times } from './times';

/** More pings than this don't pile up in a connection that is stuck. */
const WAITING = 8;

/** One connection and how it does, as far as its answers tell. */
export class Lane {
  /** The station knows who this is. */
  in = false;
  /** It answered since there last was a reason to doubt it. */
  sure = false;
  /** State came since it was asked for here. */
  fresh = false;
  /** There is a reason to be quick about an answer. */
  soon = false;
  /** What was done about a missing answer: nothing, another socket was opened, it was given up. */
  alarm: 0 | 1 | 2 = 0;
  /** When its pings went out that have no answer yet, the oldest first. */
  private pings: number[] = [];
  /** When the newest one went out that was answered. */
  answered = -Infinity;
  pinged = Date.now(); heard = Date.now();
  /** A direct connection that let us down is used again after two good answers in a row. */
  private shaky = false; private good = 0;
  constructor(readonly line: Line, private readonly times: Times) {}

  get direct() { return this.line.path === 'direct'; }
  get asked() { return this.pings.length > 0; }
  /** When the oldest question went out that is still waiting. */
  get since() { return this.pings[0] ?? Date.now(); }
  /** How long that one has been waiting, while nothing at all came. */
  get waited() { return this.pings.length ? Date.now() - Math.max(this.pings[0], this.heard) : 0; }
  get works() { return this.in && this.sure && this.waited < this.times.answerSoon; }
  /** The time of a ping that goes out now, or null when the ones before it decide. It would only wait behind them. */
  ask(soon: boolean) {
    this.pinged = Date.now(); this.soon ||= soon;
    if (this.pings.length === WAITING) return null;
    this.pings.push(this.pinged);
    return this.pinged;
  }
  /** `at` is when the ping went out. Null when it is from before the phone slept, which says nothing. Else whether it can
   * be used, now that it answered. `alone`: there is no other. */
  answer(at: number, alone: boolean) {
    if (!this.pings.includes(at)) return null;
    this.answered = at;
    this.pings = this.pings.filter(ping => ping > at); this.soon = false; this.alarm = 0;
    this.good = Date.now() - at < this.times.answerSoon ? this.good + 1 : 0;
    if (this.shaky && this.good < 2 && !alone) return false;
    this.shaky = false; this.sure = true;
    return true;
  }
  doubt() { this.sure = false; this.good = 0; this.shaky = this.direct; }
  rest() { this.pings = []; }
  /** Nothing counts before it answers. */
  wake() { this.sure = false; this.pings = []; this.alarm = 0; this.heard = Date.now(); }
}
