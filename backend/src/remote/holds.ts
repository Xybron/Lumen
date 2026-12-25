import { REMOTE_AREAS, REMOTE_LIMITS } from '../../../shared/remote-control.js';
import type { RemoteArea, RemoteHolder } from '../../../shared/remote-control.js';

interface Hold extends RemoteHolder {
  /** Since when its phone is gone or dark. */
  lostAt: number | null;
  /** Since when it shows another page, or last did something here from another page. */
  awayAt: number | null;
}

/** Which phone has which area, and which phones someone is looking at. The desktop never holds an area and
 * is never stopped. A hold that ran out is noticed when somebody asks, so nothing has to run for it. */
export class Holds {
  private looking = new Map<string, ReadonlySet<RemoteArea>>();
  private held = new Map<RemoteArea, Hold>();
  constructor(private clock: () => number) {}

  /** Someone has the remote on their screen now. */
  get watched() { return this.looking.size > 0; }

  look({ phone, name }: RemoteHolder, view: { visible: boolean; areas: RemoteArea[] } | null) {
    const now = this.clock(), pages = view?.visible ? new Set(view.areas) : null;
    // holding() first drops what ran out, so a phone that comes back too late starts without it.
    for (const area of this.holding(phone)) {
      const hold = this.held.get(area)!;
      hold.name = name;
      hold.lostAt = pages ? null : hold.lostAt ?? now;
      hold.awayAt = pages?.has(area) ? null : hold.awayAt ?? now;
    }
    if (pages) this.looking.set(phone, pages); else this.looking.delete(phone);
  }

  /** The phone did something here. From a dark phone that is a sign of life, and its time starts again. */
  take({ phone, name }: RemoteHolder, area: RemoteArea) {
    const now = this.clock(), pages = this.looking.get(phone);
    this.held.set(area, { phone, name, lostAt: pages ? null : now, awayAt: pages?.has(area) ? null : now });
  }
  release(phone: string, area: RemoteArea) { if (this.holder(area)?.phone === phone) this.held.delete(area); }

  holder(area: RemoteArea): RemoteHolder | null {
    const hold = this.held.get(area), now = this.clock();
    if (!hold) return null;
    const over = (since: number | null, limit: number) => since !== null && now - since >= limit;
    if (over(hold.lostAt, REMOTE_LIMITS.holdLostMs) || over(hold.awayAt, REMOTE_LIMITS.holdAwayMs)) { this.held.delete(area); return null; }
    return { phone: hold.phone, name: hold.name };
  }
  holding(phone: string): RemoteArea[] { return REMOTE_AREAS.filter(area => this.holder(area)?.phone === phone); }
}
