import { remoteAreasOf } from '../../../shared/remote-control.js';
import type { RemoteLinkInfo } from '../../../shared/remote-control.js';
import { guard } from './guard.js';
import type { StoredLink } from './links.js';
import { OwnSection, type Versioned } from './state.js';
import type { RemoteStationOptions } from './types.js';
import type { Visit } from './visit.js';

const PUSH_MS = 40, LEVEL_MS = 200;

/** What goes out to phones without being asked for: what changed, and how loud Main audio is. */
export class Sending {
  private readonly readySection = new OwnSection(); private readonly linkSections = new WeakMap<StoredLink, OwnSection>();
  private timer: NodeJS.Timeout | undefined; private sentAt = -Infinity;
  private levels: NodeJS.Timeout | undefined;
  constructor(private readonly options: Pick<RemoteStationOptions, 'desk' | 'station' | 'logo' | 'ready'> & { clock(): number }, private readonly visits: ReadonlyMap<string, Visit>) {}

  /** Every section this phone may see at this moment. */
  sections({ link, areas }: { link: StoredLink; areas: ReadonlySet<string> }) {
    const info: RemoteLinkInfo = { name: link.name, station: this.options.station(), logo: this.options.logo?.(), areas: remoteAreasOf(link.areas), endsAt: link.endsAt };
    let own = this.linkSections.get(link);
    if (!own) this.linkSections.set(link, own = new OwnSection());
    own.set(info);
    const seen = new Map<string, Versioned>([['link', own], ['ready', this.readySection]]);
    for (const [name, section] of this.options.desk.sections()) if (section.area === null || areas.has(section.area)) seen.set(name, section);
    return seen;
  }
  /** Asked once a second while a phone is here, and before each action. Phones hear at once when it changed. */
  ready() {
    const ready = this.options.ready();
    if (this.readySection.set(ready)) this.send('now');
    return ready;
  }
  /** Something changed. It goes out soon, together with whatever else changes until then. */
  readonly changed = () => { this.timer ??= setTimeout(guard('sending what changed', () => this.send('window')), Math.max(0, this.sentAt + PUSH_MS - this.options.clock())).unref(); };
  private send(when: 'window' | 'now') {
    clearTimeout(this.timer); this.timer = undefined; this.sentAt = this.options.clock();
    for (const visit of this.visits.values()) visit.push(when);
  }
  /** Main audio's level, for as long as someone looks at it. */
  listen() {
    const wanted = [...this.visits.values()].some(visit => visit.ear);
    if (wanted) this.levels ??= setInterval(guard('sending the level', () => {
      const level = this.options.desk.level();
      if (level !== null) for (const visit of this.visits.values()) void visit.ear?.send({ t: 'level', level: Math.round(level * 1000) / 1000 });
    }), LEVEL_MS).unref();
    else { clearInterval(this.levels); this.levels = undefined; }
  }
  close() { clearTimeout(this.timer); clearInterval(this.levels); this.timer = this.levels = undefined; }
}
