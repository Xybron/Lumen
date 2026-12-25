import type { RemotePipe } from '../../../../shared/remote-link.js';
import { PhoneSocket } from './socket';
import type { Times } from './times';

export interface SocketsWays {
  pipe(pipe: RemotePipe): void;
  /** Who can be reached may have changed. */
  changed(): void;
  /** One more is worth trying for: there is none, or the one there is doesn't answer. */
  wanted(): boolean;
  /** One at the computer's own address neither opened nor failed, or one there did open. */
  stuck(): void; opened(): void;
}

/** How many breaks in a minute the page comes back from at once. All phones of a church share the 120 new sockets a minute that
 * the relay takes from one address for one station, so on a network that keeps breaking the waits have to grow at some point. */
const QUICK = 3, MINUTE = 60_000;

/** Keeps a socket to whoever served this page: again after a break, and a second one beside a doubtful first. */
export class Sockets {
  /** The last one reached nobody. */
  failing = false;
  private readonly list: PhoneSocket[] = [];
  private tries = 0;
  /** The station answered over one of those there are now. */
  private reached = false;
  /** When it came back from a break at once. */
  private quick: number[] = [];
  private running = false;
  private hidden = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly url: string, private readonly local: boolean, private readonly times: Times, private readonly ways: SocketsWays) {}

  get count() { return this.list.length; }
  get open() { return this.list.some(socket => socket.open); }
  /** What the newest one that opened heard about the station. */
  get station() { return this.list.filter(socket => socket.open).at(-1)?.station ?? null; }
  start() { this.running = true; this.tries = 0; if (!this.list.length) this.dial(); }
  stop() { this.running = false; clearTimeout(this.timer); for (const socket of [...this.list]) socket.close(); }
  good() { this.reached = true; }
  /** One more, now. False when one is on its way, and not for longer than `patience`: on a slow network each would else be closed
   * for the next one, and none would ever get there. */
  another(patience = Infinity) {
    const coming = this.list.filter(socket => !socket.talks);
    if (!this.running || coming.some(({ since }) => Date.now() - since < patience)) return false;
    for (const socket of coming) socket.close();
    if (this.list.length > 1) this.list[0].close();
    this.dial();
    return true;
  }
  rest(hidden: boolean) {
    this.hidden = hidden;
    for (const socket of [...this.list]) socket.rest(hidden);
    if (!hidden && !this.list.length && this.ways.wanted()) this.another();
  }

  private dial() {
    clearTimeout(this.timer);
    const { local, times } = this;
    const socket = new PhoneSocket(this.url, local ? times.openLocal : times.open, this.hidden, times, {
      pipe: this.ways.pipe,
      changed: () => { if (socket.open) { this.failing = false; if (local) this.ways.opened(); } this.ways.changed(); },
      over: () => {
        this.list.splice(this.list.indexOf(socket), 1);
        if (socket.station === null) this.failing = true;
        if (!this.list.length) { if (this.reached) this.hurry(); this.reached = false; }
        if (local && socket.stuck) this.ways.stuck();
        this.ways.changed(); this.again();
      },
    });
    this.list.push(socket);
  }
  private hurry() {
    this.quick = this.quick.filter(at => Date.now() - at < MINUTE);
    if (this.quick.length < QUICK) { this.quick.push(Date.now()); this.tries = 0; }
  }
  /** Not while nobody looks: coming back starts at once. */
  private again() {
    clearTimeout(this.timer);
    if (!this.running || this.hidden || !this.ways.wanted()) return;
    const wait = this.times.redial[Math.min(this.tries++, this.times.redial.length - 1)];
    this.timer = setTimeout(() => { if (this.ways.wanted()) this.another(); }, wait * (.75 + Math.random() / 2));
  }
}
