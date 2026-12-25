import { randomBytes } from 'node:crypto';
import type { StationMessage } from '../../../shared/remote-control.js';
import type { RemotePipe } from '../../../shared/remote-link.js';
import type { Connection } from './connection.js';
import { guard } from './guard.js';
import type { HeardAs } from './messages.js';
import type { RemoteDirect, RemoteDirectPeer, RemoteRelay } from './types.js';
import type { Visit } from './visit.js';

/** For one offer. A phone has one for every network it is on. */
const CANDIDATES = 40;
interface Line {
  n: number; peer: RemoteDirectPeer | null;
  /** Where the page asked for it, so it hears about it there. */
  asked: Connection;
  u: number; answered: boolean; candidates: number; shown: string; inside: boolean;
}
export interface PicturesHost {
  readonly direct: RemoteDirect;
  /** Null while this computer's key is being replaced. */
  relay(): RemoteRelay | null;
  /** One phone may start, or look for a new way, only so often. */
  mayStart(phone: string): boolean;
  meet(pipe: RemotePipe, visit: Visit, n: number): void;
  news(): void;
}

/** One page's direct connection. The page numbers them: a new one replaces the one before it. */
export class PhonePictures {
  private line: Line | null = null;
  private last = -1;
  /** This page's TURN password. The same one for every try, because there are only so many a day. */
  private own: string | null = null;
  constructor(private readonly visit: Visit, private readonly host: PicturesHost) {}
  /** This page asked for this connection, and still wants it. */
  expects(n: number) { return this.line?.n === n; }
  get inside() { return this.line?.inside === true; }

  start(asked: Connection, { n, via }: HeardAs<'rtc-start'>) {
    if (n <= this.last || !this.host.mayStart(this.visit.phone)) return;
    this.end(); this.last = n;
    const line: Line = this.line = { n, peer: null, asked, u: 0, answered: true, candidates: 0, shown: '', inside: false };
    const current = <V extends unknown[]>(run: (...values: V) => void) => guard('a direct connection', (...values: V) => { if (this.line === line) run(...values); }, () => this.over(line, 'error'));
    guard('starting a direct connection', async () => {
      const ice = await this.servers(line, via);
      if (this.line !== line) return;
      const pictures = this.visit.shown.pictures; line.shown = JSON.stringify(pictures);
      line.peer = this.host.direct.open({
        tiles: this.visit.areas().has('scenes'), pictures, via, ice: ice.engine,
        onoffer: current(({ u, sdp, pictures, full }) => {
          Object.assign(line, { u, answered: false, candidates: 0 });
          this.tell({ t: 'rtc-offer', n, u, sdp, ice: ice.phone, pictures, ...(full && { full }) });
        }),
        oncandidate: current(candidate => this.tell({ t: 'rtc-ice', n, candidate })),
        onpipe: current(pipe => this.host.meet(pipe, this.visit, n)),
        onend: current(why => this.over(line, why)),
      });
      if (!line.peer) this.over(line, 'engine');
    }, () => this.over(line, 'error'))();
  }
  /** Never the same list on both sides, or the way inside the building may never be chosen. */
  private async servers(line: Line, via: 'any' | 'internet') {
    const relay = this.host.relay();
    if (line.asked.path === 'local' || !relay) return { engine: [], phone: [] };
    const { stun, turn } = await relay.ice('engine'), engine = [...stun, ...turn];
    if (via === 'any' || this.line !== line) return { engine, phone: stun };
    const own = await relay.ice(this.own ??= randomBytes(9).toString('base64url'));
    return { engine, phone: [...own.stun, ...own.turn] };
  }
  /** What fails in here ends this direct connection, and never the one the phone works over. */
  private with(n: number, run: (peer: RemoteDirectPeer, line: Line) => void) {
    const { line } = this, peer = line?.peer;
    if (line?.n === n && peer) guard('a direct connection', () => run(peer, line), () => this.over(line, 'error'))();
  }
  answer({ n, u, sdp }: HeardAs<'rtc-answer'>) { this.with(n, (peer, line) => { if (u === line.u && !line.answered) { line.answered = true; peer.answer(u, sdp); } }); }
  candidate({ n, candidate }: HeardAs<'rtc-ice'>) { this.with(n, (peer, line) => { if (++line.candidates <= CANDIDATES) peer.candidate(candidate); }); }
  restart({ n }: HeardAs<'rtc-restart'>) { this.with(n, peer => { if (this.host.mayStart(this.visit.phone)) peer.restart(); }); }
  path({ n, inside }: HeardAs<'rtc-path'>) { this.with(n, (peer, line) => { if (inside !== line.inside) { line.inside = inside; peer.inside(inside); this.host.news(); } }); }

  /** Only what is on the screen, and what the link allows. */
  show(pictures = this.visit.shown.pictures) {
    const shown = JSON.stringify(pictures);
    if (this.line) this.with(this.line.n, (peer, line) => { if (shown !== line.shown) { line.shown = shown; peer.show(pictures); } });
  }
  /** Nothing more to see, while the last message is still on its way. */
  rest() { this.show({ program: false, scenes: false }); }
  /** Its pipe closed. When the engine page is why, it says so in the same moment. */
  lost() { const { line } = this; if (line) queueMicrotask(guard('the end of a direct connection', () => this.over(line, 'error'))); }
  private over(line: Line, why: 'engine' | 'error') {
    if (this.line !== line) return;
    this.tell({ t: 'rtc-off', n: line.n, why }); this.end();
  }
  end() {
    const { line, own } = this;
    if (own && this.visit.over) { this.own = null; guard('taking back a TURN password', () => this.host.relay()?.forget(own))(); }
    if (!line) return;
    this.line = null;
    this.visit.connections.get('direct')?.close();
    guard('the end of a direct connection', () => line.peer?.close())();
    this.host.news();
  }
  private tell(message: StationMessage) {
    const { connections } = this.visit, asked = this.line?.asked;
    const open = asked && [...connections.values()].includes(asked) ? asked : connections.get('internet') ?? connections.get('local') ?? connections.get('direct');
    void open?.send(message);
  }
}
