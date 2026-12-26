import { REMOTE_AREAS, REMOTE_LIMITS } from '../../../shared/remote-control.js';
import type { RemoteEnd, RemotePhone } from '../../../shared/remote-control.js';
import type { RemotePipe } from '../../../shared/remote-link.js';
import type { Connection, Parting } from './connection.js';
import { guard } from './guard.js';
import { phoneIdOf, type KnownPhone, type LinkStore, type StoredLink } from './links.js';
import type { HeardAs } from './messages.js';
import { Sending } from './sending.js';
import { Taps } from './taps.js';
import type { RemoteRelay, RemoteStationOptions } from './types.js';
import { Visit, visitKey, type VisitHost } from './visit.js';

/** Pages of one phone. */
export const PAGES = 3;
/** How long what a page asked for is remembered after it went away. */
const KEPT_MS = 10 * 60_000;
/** Pro time counts someone who was seen in the last minute. */
const USED_MS = 30_000;
/** Starting a direct connection, or looking for a new way, for one phone. */
const START_PAUSE_MS = 2000, STARTS = 30, STARTS_MS = 10 * 60_000;

type Options = Pick<RemoteStationOptions, 'desk' | 'direct' | 'station' | 'logo' | 'ready' | 'used'> & {
  links: LinkStore; parting: Parting; clock(): number; relay(): RemoteRelay | null;
  /** What the dialog shows changed. */
  news(): void;
  meet(pipe: RemotePipe, visit: Visit, n: number): void;
};
/** Everyone who is in: who has a place, and what the desk hears about them. */
export class Visits {
  private readonly all = new Map<string, Visit>();
  private readonly past = new Map<string, { taps: Taps; until: number }>();
  private readonly names = new Map<string, string>(); private readonly looks = new Map<string, string>();
  private readonly starts = new Map<string, number[]>();
  private usedAt = -Infinity;
  private readonly host: VisitHost; private readonly sending: Sending;
  readonly changed: () => void;
  constructor(private readonly options: Options) {
    this.sending = new Sending(options, this.all); this.changed = this.sending.changed;
    this.host = {
      ...options, changed: this.changed, ready: () => this.sending.ready(), sections: visit => this.sending.sections({ link: visit.link, areas: visit.areas() }),
      looked: visit => this.looked(visit), leave: visit => this.leave(visit), mayStart: phone => this.mayStart(phone),
    };
  }
  get size() { return this.all.size; }
  private of(phone: string) { return [...this.all.values()].filter(visit => visit.phone === phone); }

  // ── Coming in ─────────────────────────────────────────────────────────────
  /** 16 phones at a time. One that a person or a code let in always gets a place: of the phones nobody was asked
   * about, the one that did nothing for the longest time makes room. */
  room(phone: string, asked: boolean) {
    const phones = [...new Set([...this.all.values()].map(visit => visit.phone))];
    if (phones.includes(phone) || phones.length < REMOTE_LIMITS.phones) return true;
    if (!asked) return false;
    const last = (visits: Visit[]) => Math.max(...visits.map(visit => visit.usedAt));
    const [idle] = phones.map(other => this.of(other)).filter(visits => visits.every(visit => visit.known.letIn === 'open')).sort((a, b) => last(a) - last(b));
    for (const visit of idle ?? []) void this.end(visit, 'full');
    return true;
  }
  /** False when there is no place. */
  enter(connection: Connection, { page, n, have }: Pick<HeardAs<'hello'>, 'page' | 'n' | 'have'>, link: StoredLink, known: KnownPhone) {
    const phone = phoneIdOf(known), key = visitKey(link, known, page);
    let visit = this.all.get(key);
    // Its first state says whether it may work now, not a second ago.
    this.sending.ready();
    if (!visit) {
      if (!this.room(phone, known.letIn !== 'open')) return false;
      for (const older of this.of(phone).slice(0, 1 - PAGES)) void this.end(older, 'full');
      visit = new Visit(this.host, key, link, known, this.nameOf(phone, known.name), this.past.get(key)?.taps ?? new Taps());
      this.past.delete(key); this.all.set(key, visit);
    }
    visit.attach(connection, { n, have });
    this.options.links.seen(link, known); this.looked(visit); this.options.news();
    return true;
  }
  /** Two people called Daniel can both be in. The second is Daniel 2 for as long as he is. */
  private nameOf(phone: string, name: string) {
    let shown = this.names.get(phone) ?? name;
    for (let count = 2; this.hasName(shown, phone); count++) shown = `${name} ${count}`;
    this.names.set(phone, shown);
    return shown;
  }
  /** Another phone that is in shows this name. */
  hasName(name: string, phone: string) { return [...this.names].some(([other, shown]) => other !== phone && shown.toLocaleLowerCase() === name.toLocaleLowerCase()); }

  // ── Leaving ───────────────────────────────────────────────────────────────
  end(visit: Visit, reason: RemoteEnd | null) {
    if (this.all.get(visit.key) === visit) {
      this.all.delete(visit.key);
      if (visit.taps.size) this.past.set(visit.key, { taps: visit.taps, until: this.options.clock() + KEPT_MS });
    }
    const told = visit.end(reason);
    this.looked(visit); this.options.news();
    return told;
  }
  private leave(visit: Visit) {
    this.options.links.forget(visit.link, visit.known);
    for (const other of [...this.all.values()]) if (other.known === visit.known) void this.end(other, other === visit ? null : 'removed');
  }
  /** Resolves when everyone was told. */
  async endAll(reason: RemoteEnd | null) { await Promise.all([...this.all.values()].map(visit => this.end(visit, reason))); }
  /** After a change to a link. Whoever may no longer stay goes at once. The others see only what is theirs now. */
  review() { this.each(visit => { if (!this.sendAway(visit)) this.looked(visit); }); this.changed(); }
  /** Ends the visit of a phone that may no longer be here. */
  private sendAway(visit: Visit) { const reason = this.options.links.mustGo(visit.link, visit.known); if (reason) void this.end(visit, reason); return reason !== null; }
  /** What fails for one phone ends that phone's visit, and nobody else's. */
  private each(run: (visit: Visit) => void) { for (const visit of [...this.all.values()]) guard('a phone', run, () => { void this.end(visit, null); })(visit); }

  // ── What is on their screens ──────────────────────────────────────────────
  /** All pages of one phone together. */
  private looked(visit: Visit) {
    visit.pictures.show();
    const { phone, name } = visit, own = this.of(phone), shown = own.map(other => other.shown);
    const view = own.length ? { visible: shown.some(({ visible }) => visible), areas: REMOTE_AREAS.filter(area => shown.some(({ areas }) => areas.includes(area))) } : null;
    const text = JSON.stringify(view), news = text !== (this.looks.get(phone) ?? 'null');
    if (view) this.looks.set(phone, text); else { this.looks.delete(phone); this.names.delete(phone); }
    if (news) guard('telling the desk who looks', () => this.options.desk.look({ phone, name }, view))();
    this.sending.listen(); this.use();
  }
  private readonly use = guard('counting Pro time', () => {
    const now = this.options.clock();
    if (now - this.usedAt < USED_MS || ![...this.all.values()].some(visit => visit.shown.visible)) return;
    this.usedAt = now; this.options.used();
  });
  private mayStart(phone: string) {
    const now = this.options.clock(), times = (this.starts.get(phone) ?? []).filter(at => now - at < STARTS_MS);
    if (times.length >= STARTS || now - (times.at(-1) ?? -Infinity) < START_PAUSE_MS) return false;
    this.starts.set(phone, [...times, now]);
    return true;
  }
  /** Whether a phone is here now, and how. */
  presence(link: StoredLink, known: KnownPhone): Pick<RemotePhone, 'connected' | 'network' | 'areas'> {
    const here = [...this.all.values()].filter(visit => visit.link === link && visit.known === known && visit.connections.size);
    if (!here.length) return { connected: false, network: null, areas: [] };
    const same = here.some(({ connections, pictures }) => connections.has('local') || connections.has('direct') && pictures.inside);
    return { connected: true, network: same ? 'same' : 'internet', areas: this.options.desk.holding(phoneIdOf(known)) };
  }

  /** Once a second. */
  tick() {
    const now = this.options.clock(), over = <K>(map: Map<K, unknown>, isOver: (key: K) => boolean) => { for (const key of [...map.keys()]) if (isOver(key)) map.delete(key); };
    if (this.all.size) guard('asking whether phones may work', () => this.sending.ready())();
    this.each(visit => {
      if (this.sendAway(visit)) return;
      if (visit.connections.size) this.options.links.seen(visit.link, visit.known);
      else if (now - visit.lostAt >= REMOTE_LIMITS.returnMs) void this.end(visit, null);
    });
    over(this.past, key => now >= this.past.get(key)!.until);
    over(this.starts, phone => now - this.starts.get(phone)!.at(-1)! >= STARTS_MS);
    this.use();
  }
  close() { void this.endAll(null); this.sending.close(); }
}
