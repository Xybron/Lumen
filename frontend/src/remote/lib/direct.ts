import type { PhoneMessage, RemoteEngine } from '../../../../shared/remote-control';
import type { RemotePipe } from '../../../../shared/remote-link.js';
import type { RemotePictures } from '../types';
import { Attempts, type Remembered } from './attempts';
import { isPrivate, readCandidate, staysInside } from './inside';
import { Peer } from './peer';
import { PictureWatch, Stillness } from './picture-watch';
import { PICTURES, type PictureName, type Pictures } from './pictures';
import type { Times } from './times';
import type { DirectMessage } from './visit';

export interface DirectWays {
  /** False when nobody is listening. */
  send(message: PhoneMessage): boolean;
  pipe(pipe: RemotePipe): void;
  /** Asked for only once the phone is in. */
  kept(): Remembered;
  changed(): void;
}
/** What the rest of the page knows that matters here. */
export interface Around {
  /** Studio's engine, once the phone is in. */
  engine: RemoteEngine | undefined;
  /** What the station can be asked for a connection over. */
  relay: object | null;
  /** Someone looks at the page, and at a screen with pictures of the scenes. */
  seen: boolean; scenes: boolean;
  /** The station doesn't answer over the direct connection any more. */
  silent: boolean;
}
/** How long Android's question about nearby devices may stay open before the next try, which can't hurt. */
const QUESTION = 15_000;
/** Once it is known, the way it found is looked at once in this many looks at the pictures. */
const PATH = 4;

/** The direct connection to the computer: the live pictures, and the shortest way for taps. */
export class Direct {
  moving: RemotePictures['moving'] = { program: false, tiles: false };
  inside = false;
  /** Other phones have all the pictures the computer can send. */
  full = false;
  private around: Around = { engine: undefined, relay: null, seen: true, scenes: false, silent: false };
  private relay: object | null = null;
  private readonly attempts: Attempts;
  private peer: Peer | null = null;
  /** What the newest offer carries. */
  private carries: Record<PictureName, boolean> = { program: false, tiles: false };
  /** A picture came over this connection. */
  private came = false;
  private watches: Record<PictureName, PictureWatch>;
  private stillness: Stillness;
  private looking = false; private untilPath = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The computer's own address in the building. */
  private address = '';
  private asked = false;
  private android = 0;
  /** Lockdown Mode on an iPhone takes direct connections away. Everything but the pictures works without. */
  private able = typeof RTCPeerConnection === 'function';

  constructor(private readonly options: { pictures: Pictures; local: boolean; android: Promise<number> }, private readonly ways: DirectWays, private readonly times: Times) {
    this.watches = { program: new PictureWatch(times), tiles: new PictureWatch(times) }; this.stillness = new Stillness(times);
    this.attempts = new Attempts(ways.kept, options.local, {
      start: (n, via) => ways.send({ t: 'rtc-start', n, via }), restart: n => ways.send({ t: 'rtc-restart', n }),
      drop: n => { this.drop(); ways.send({ t: 'rtc-end', n }); }, changed: ways.changed,
    }, times);
    // Someone waits for the first one, and not for the next time everything is looked at.
    options.pictures.drew = name => { if (!this.moving[name]) void this.look(); };
    void options.android.then(version => { this.android = version; });
  }

  get state(): RemotePictures['state'] {
    const { engine } = this.around;
    if (engine && engine.state !== 'on') return engine.state === 'starting' ? 'starting' : 'off';
    if (!this.able || this.full || this.attempts.failed) return 'none';
    return this.attempts.state === 'on' && (this.came || engine?.rest === 'all') ? 'on' : 'starting';
  }
  get why(): RemotePictures['why'] { return this.state !== 'none' ? null : !this.able ? 'browser' : this.full ? 'full' : 'network'; }
  /** Since Android 17 a page reaches the building only after someone allowed it. Worth asking only when nothing else works. */
  get nearby() { return this.android >= 17 && !this.options.local && !this.asked && this.attempts.failed && !!this.address && this.around.engine?.state === 'on'; }

  set(around: Around) {
    const { around: before, attempts } = this, { engine, relay, seen, silent } = around;
    this.around = around;
    if (!seen && before.seen) this.stand();
    if (!this.able) return;
    if (relay && relay !== this.relay) { this.relay = relay; attempts.elsewhere(); }
    attempts.set({ engine: engine?.state === 'on', relay: !!relay, hidden: !seen });
    if (silent && !before.silent) attempts.nudge();
  }
  hear(message: DirectMessage) {
    if (message.n !== this.attempts.n) return;
    if (message.t === 'rtc-off') { this.attempts.off(message.n); return; }
    if (message.t === 'rtc-ice') {
      const read = readCandidate(message.candidate.candidate ?? '');
      if (read?.type === 'host' && isPrivate(read.address) && !read.address.includes(':')) this.address ||= read.address;
      this.peer?.add(message.candidate); return;
    }
    if (!this.attempts.offered(message.n)) return;
    this.full = !!message.full; this.carries = { program: message.pictures.program, tiles: message.pictures.scenes };
    if (!this.peer && !this.open(message.n, message.ice)) return;
    this.peer!.take(message); this.ways.changed();
  }
  /** The phone is on another network, or was away. `dead`: nobody answers over this connection any more. */
  moved(dead = false) { this.attempts.moved(dead); }
  retry() { if (this.able) this.attempts.retry(); }
  /** Chrome and Android ask their questions when a page calls the computer. The call itself leads nowhere. */
  allowNearby() {
    this.asked = true; this.ways.changed();
    const call = fetch(`http://${this.address}/`, { mode: 'no-cors', targetAddressSpace: 'local' } as RequestInit).catch(() => {});
    void Promise.race([call, new Promise(done => setTimeout(done, QUESTION))]).then(() => { this.attempts.moved(); this.retry(); });
  }
  close() { this.attempts.close(); this.drop(); this.options.pictures.clear(); }

  private open(n: number, ice: RTCIceServer[]) {
    const mine = (run: () => void) => () => { if (n === this.attempts.n) run(); };
    try {
      this.peer = new Peer(this.attempts.via, ice, {
        answer: (u, sdp) => { this.ways.send({ t: 'rtc-answer', n, u, sdp }); this.attempts.answered(n); },
        candidate: candidate => this.ways.send({ t: 'rtc-ice', n, candidate }),
        pipe: this.ways.pipe, picture: (name, track) => this.options.pictures.show(name, track),
        connected: mine(() => this.attempts.connected(n)), failed: mine(() => this.attempts.broke(n)), ended: mine(() => this.attempts.off(n)),
      });
    } catch { this.able = false; this.attempts.close(); this.ways.send({ t: 'rtc-end', n }); this.ways.changed(); return false; }
    this.timer = setInterval(() => void this.look(), this.times.look);
    return true;
  }
  private drop() {
    clearInterval(this.timer); this.peer?.close(); this.peer = null;
    this.came = false; this.full = false; this.inside = false; this.untilPath = 0; this.stand();
    this.watches = { program: new PictureWatch(this.times), tiles: new PictureWatch(this.times) };
  }
  /** What the elements show is old from now on. */
  private stand() {
    for (const name of PICTURES) this.watches[name].rest();
    if (this.moving.program || this.moving.tiles) { this.moving = { program: false, tiles: false }; this.ways.changed(); }
  }

  private async look() {
    const { peer, around: { engine, seen, scenes }, watches, carries } = this;
    if (!peer || !seen || this.looking) return;
    this.looking = true;
    try {
      const [program, tiles] = await Promise.all([peer.frames('program'), peer.frames('tiles')]);
      if (--this.untilPath <= 0 && await this.follow(peer)) this.untilPath = PATH;
      if (peer !== this.peer || !this.around.seen) return;
      const now = Date.now(), on = this.attempts.state === 'on' && engine?.state === 'on', decoded = { program, tiles };
      const expected = { program: on && carries.program && engine.rest !== 'all', tiles: on && carries.tiles && scenes && !engine.rest };
      for (const name of PICTURES) {
        const drawn = this.options.pictures.drawn(name);
        this.options.pictures.keep(name);
        watches[name].read(decoded[name], drawn, expected[name], now);
        if (!this.options.pictures.blocked && watches[name].stuck(drawn, now)) this.options.pictures.again(name);
      }
      // Without the relay nothing can be done about it, and what is done then doesn't count.
      const still = this.attempts.can ? this.stillness.check(Object.values(watches), now) : null;
      if (still === 'restart') this.attempts.nudge(); else if (still === 'renew') this.attempts.renew();
      const moving = { program: watches.program.moving, tiles: watches.tiles.moving };
      this.came ||= program > 0;
      if (moving.program !== this.moving.program || moving.tiles !== this.moving.tiles) this.moving = moving;
      this.ways.changed();
    } finally { this.looking = false; }
  }
  /** False while there is no way yet, or nobody to tell. Pictures stay light until the station hears that this one is short. */
  private async follow(peer: Peer) {
    const path = await peer.path();
    if (peer !== this.peer || !path) return false;
    const inside = staysInside(path.here, path.there, peer.own);
    if (inside !== this.inside) { if (!this.ways.send({ t: 'rtc-path', n: this.attempts.n, inside })) return false; this.inside = inside; }
    return true;
  }
}
