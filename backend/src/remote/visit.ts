import { remoteAreasOf } from '../../../shared/remote-control.js';
import type { RemoteAction, RemoteArea, RemoteEnd, RemotePath, RemoteQuestion, RemoteReady } from '../../../shared/remote-control.js';
import { ProductionError } from '../production-store.js';
import type { Connection, Parting } from './connection.js';
import { guard } from './guard.js';
import { phoneIdOf, type KnownPhone, type LinkStore, type StoredLink } from './links.js';
import { readMessage, type HeardAs } from './messages.js';
import { PhonePictures, type PicturesHost } from './pictures.js';
import type { Versioned } from './state.js';
import type { Taps } from './taps.js';
import type { RemoteDesk, RemoteVisitor } from './types.js';

/** One page of one phone on one link. A page's own number says nothing without the token it came with. */
export const visitKey = (link: StoredLink, known: KnownPhone, page: string) => `${link.id} ${known.hash} ${page}`;

export interface VisitHost extends PicturesHost {
  readonly links: LinkStore; readonly desk: RemoteDesk; readonly parting: Parting;
  clock(): number;
  ready(): RemoteReady;
  /** Everything this phone may see now. */
  sections(visit: Visit): Map<string, Versioned>;
  /** Send what is new, soon. */
  changed(): void;
  looked(visit: Visit): void;
  leave(visit: Visit): void;
}

/** One page load of one phone that is in, over all its connections. */
export class Visit implements RemoteVisitor {
  readonly phone: string;
  /** One for each path, the newest. */
  readonly connections = new Map<RemotePath, Connection>();
  readonly pictures: PhonePictures;
  over = false;
  /** When it last did something, and when its last connection went away. */
  usedAt: number; lostAt = 0;
  private view: Pick<HeardAs<'view'>, 'visible' | 'areas' | 'pictures'> = { visible: false, areas: [], pictures: { program: false, scenes: false } };
  /** The connection that gets the state. Only the page moves it. */
  private carrier: Connection | null = null;
  private used = 0; private viewed = 0;
  constructor(private readonly host: VisitHost, readonly key: string, readonly link: StoredLink, readonly known: KnownPhone, readonly name: string, readonly taps: Taps) {
    this.phone = phoneIdOf(known); this.usedAt = host.clock(); this.pictures = new PhonePictures(this, host);
  }

  // ── What the desk asks ────────────────────────────────────────────────────
  areas(): ReadonlySet<RemoteArea> { return new Set(remoteAreasOf(this.link.areas)); }
  check() { if (this.over || this.host.links.mustGo(this.link, this.known)) throw new ProductionError(403, 'This phone can’t control Lumen any more.'); }

  /** What is on its screen, as far as its link allows. */
  get shown() {
    const { view } = this, allowed = this.areas(), visible = view.visible && this.connections.size > 0 && !this.over;
    return { visible, areas: visible ? view.areas.filter(area => allowed.has(area)) : [], pictures: { program: visible && view.pictures.program, scenes: visible && view.pictures.scenes && allowed.has('scenes') } };
  }
  /** Where Main audio's level goes. Never through the relay. */
  get ear() { return this.shown.areas.includes('audio') ? this.connections.get('direct') ?? this.connections.get('local') ?? null : null; }

  // ── Connections ───────────────────────────────────────────────────────────
  attach(connection: Connection, { n, have }: Pick<HeardAs<'hello'>, 'n' | 'have'>) {
    const older = this.connections.get(connection.path);
    this.connections.set(connection.path, connection); connection.visit = this; older?.close();
    void connection.send({ t: 'welcome', v: 1, clock: this.host.clock(), phone: { id: this.phone, name: this.name }, features: [] });
    if (have) this.use(connection, n, have);
  }
  lost(connection: Connection) {
    if (this.carrier === connection) this.carrier = null;
    if (this.connections.get(connection.path) !== connection) return;
    this.connections.delete(connection.path);
    if (!this.connections.size) this.lostAt = this.host.clock();
    if (this.over) { if (connection.path === 'direct') this.pictures.end(); return; }
    if (connection.path === 'direct') this.pictures.lost();
    this.host.looked(this); this.host.news();
  }
  private use(connection: Connection, n: number, have: Record<string, string>) {
    if (n < this.used) return;
    this.used = n; this.carrier = connection; connection.feed.begin(have); this.push('always');
  }
  readonly push = guard('sending what changed', (when: 'window' | 'now' | 'always') => { if (!this.over) this.carrier?.feed.push(this.host.sections(this), when); }, () => this.carrier?.close('error'));
  /** It hears why, on every connection. Resolves when that is on its way, and never rejects. */
  async end(reason: RemoteEnd | null) {
    if (this.over) return;
    this.over = true;
    const connections = [...this.connections.values()];
    // The pictures stop now. What carries the last message goes with it.
    if (reason && this.connections.has('direct')) this.pictures.rest(); else this.pictures.end();
    if (!reason) for (const connection of connections) connection.close();
    else await Promise.all(connections.map(connection => this.host.parting.end(connection, { t: 'bye', reason })));
  }

  // ── Messages ──────────────────────────────────────────────────────────────
  ready() { return this.host.ready(); }
  /** What an action changed goes out before its answer. */
  async act(action: RemoteAction, at: number) { const done = await this.host.desk.act(this, action, at); this.push('now'); return done; }
  ask(question: RemoteQuestion): Promise<unknown> { return this.host.desk.ask(this, question); }
  heard(connection: Connection, value: unknown) {
    const message = this.over ? null : readMessage(value);
    switch (message?.t) {
      case 'hello': connection.close('hello'); return;
      case 'ping': void connection.send({ t: 'pong', at: message.at, clock: this.host.clock() }); return;
      case 'got': if (connection.feed.arrived(message.n)) this.host.changed(); return;
      case 'use': this.use(connection, message.n, message.have); return;
      case 'view': if (message.n >= this.viewed) { this.viewed = message.n; this.view = message; this.usedAt = this.host.clock(); this.host.looked(this); } return;
      case 'do': this.usedAt = this.host.clock(); this.taps.do(this, connection, message); return;
      case 'ask': this.usedAt = this.host.clock(); void this.taps.ask(this, connection, message); return;
      case 'rtc-start': this.pictures.start(connection, message); return;
      case 'rtc-answer': this.pictures.answer(message); return;
      case 'rtc-ice': this.pictures.candidate(message); return;
      case 'rtc-restart': this.pictures.restart(message); return;
      case 'rtc-path': this.pictures.path(message); return;
      case 'rtc-end': if (this.pictures.expects(message.n)) this.pictures.end(); return;
      case 'leave': this.host.leave(this); return;
    }
  }
}
