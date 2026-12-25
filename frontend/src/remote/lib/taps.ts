import type { PhoneMessage, RemoteAction, StationMessage } from '../../../../shared/remote-control';
import { remoteTargetOf } from '../../../../shared/remote-control.js';
import type { RemoteOutcome } from '../types';
import type { Line } from './line';
import type { Times } from './times';

type Done = Extract<StationMessage, { t: 'done' }>;
interface Tap {
  message: Extract<PhoneMessage, { t: 'do' }>; target: string;
  /** Where it went out. The station runs it once, however often it comes. */
  on: Set<Line>;
  /** The person was told that nobody knows. From then on `settle` is for later. */
  unknown: boolean;
  /** It is so old that the station wouldn't run it any more, so it may be asked about. */
  old: boolean;
  /** Where it was asked about after that. */
  asked: Line | null;
  settle(outcome: RemoteOutcome): void;
  timers: ReturnType<typeof setTimeout>[];
}
export interface TapWays {
  /** Where taps go now, or null while none may be made. */
  line(): Line | null;
  /** Another connection that works, besides these. */
  other(than: ReadonlySet<Line>): Line | null;
  /** The station's clock for a tap made now. */
  time(): number;
  /** No answer came in good time: something may be wrong with the connection. */
  slow(): void;
  /** The station says that this phone's time is wrong. */
  late(): void;
}

/** Taps on their way. None is lost without a word, none runs twice, and none runs long after it was made. */
export class Taps {
  private readonly open = new Map<string, Tap>();
  /** The newest tap for each thing that taps change. An older one is never sent again as if it still counted. */
  private readonly newest = new Map<string, Tap>();
  private count = 0;
  constructor(private readonly ways: TapWays, private readonly times: Times) {}

  act(action: RemoteAction): Promise<RemoteOutcome> {
    const line = this.ways.line(), { times } = this;
    if (!line) return Promise.resolve({ ok: false, why: 'offline', message: 'This phone isn’t connected.' });
    return new Promise(settle => {
      const id = `t${++this.count}`;
      const tap: Tap = { message: { t: 'do', id, at: this.ways.time(), action }, target: remoteTargetOf(action), on: new Set(), unknown: false, old: false, asked: null, settle, timers: [] };
      this.open.set(id, tap); this.newest.set(tap.target, tap);
      this.send(tap, line);
      tap.timers = [setTimeout(() => this.slow(tap), times.tapAgain), setTimeout(() => this.unknown(tap), times.tapUnknown), setTimeout(() => { tap.old = true; this.back(); }, times.tapLater)];
    });
  }
  done(message: Done) {
    const tap = this.open.get(message.id);
    if (!tap) return;
    this.drop(tap);
    if (message.ok) { tap.settle({ ok: true }); return; }
    const { why, message: words, by, area } = message;
    // Asked about so late on purpose, the answer says that it never ran, not that the time is wrong.
    if (why === 'late' && !tap.unknown) this.ways.late();
    tap.settle({ ok: false, why, message: words, ...by === undefined ? {} : { by }, ...area === undefined ? {} : { area } });
  }
  /** Nothing more may come from where taps went before. What still waits goes there again, in order. */
  moved(line: Line) {
    for (const tap of this.open.values()) if (!tap.unknown && !tap.on.has(line) && this.newest.get(tap.target) === tap) this.send(tap, line);
    this.back();
  }
  /** Taps can be made again, so the station can also say what became of older ones. It never runs them now: they are too late. */
  back() {
    const line = this.ways.line();
    if (!line) return;
    for (const tap of this.open.values()) if (tap.old && tap.asked !== line) { tap.asked = line; this.send(tap, line); }
  }
  /** Nobody can say any more what became of these: the station forgot this page, or this page is leaving. */
  forget() {
    for (const tap of [...this.open.values()]) { this.drop(tap); if (!tap.unknown) tap.settle(this.nobodyKnows(() => {})); }
    this.newest.clear();
  }

  private send(tap: Tap, line: Line) { tap.on.add(line); line.send(tap.message); }
  private slow(tap: Tap) {
    this.ways.slow();
    const other = this.newest.get(tap.target) === tap ? this.ways.other(tap.on) : null;
    if (other) this.send(tap, other);
  }
  private unknown(tap: Tap) {
    tap.settle(this.nobodyKnows(later => { tap.settle = later; }));
    tap.unknown = true;
  }
  private nobodyKnows(later: (settle: (outcome: RemoteOutcome) => void) => void): RemoteOutcome {
    return { ok: false, why: 'unknown', message: 'No answer came.', later: new Promise(later) };
  }
  private drop(tap: Tap) { this.open.delete(tap.message.id); tap.timers.forEach(clearTimeout); if (this.newest.get(tap.target) === tap) this.newest.delete(tap.target); }
}
