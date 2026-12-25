import { REMOTE_LIMITS } from '../../../shared/remote-control.js';

/** What the station remembers about each thing phones can change (remoteTargetOf): what it shows, since when,
 * which phones made that themselves, and every phone's newest tap for it.
 *
 * Someone who presses Next three times still sees the first verse when they press the third time. Those taps
 * count, because what is live is the result of their own last one. The moment anything else goes live there,
 * even if it then goes back, that is forgotten: they pressed for something they no longer see. */
export class Targets {
  private shown = new Map<string, { key: string; since: number; by: Set<string> }>();
  private taps = new Map<string, number>();
  constructor(private clock: () => number) {}

  shows(target: string, key: string) {
    const now = this.shown.get(target);
    // What the first look finds may have been there for long.
    if (now?.key !== key) this.shown.set(target, { key, since: now ? this.clock() : -Infinity, by: new Set() });
  }
  /** This phone's action led to `key`, or found it there. */
  did(target: string, key: string, phone: string) { const now = this.shown.get(target); if (now?.key === key) now.by.add(phone); }
  own(target: string, key: string, phone: string) { const now = this.shown.get(target); return now?.key === key && now.by.has(phone); }
  /** Since a tap made at `at`, someone else changed this to something other than `key`. Theirs is newer. */
  overtaken(target: string, key: string, phone: string, at: number) { const now = this.shown.get(target); return !!now && now.key !== key && now.since > at && !now.by.has(phone); }
  /** Nobody follows what is live any more, so it may change unseen. What is different at the next look counts as new then. */
  forget() { for (const { by } of this.shown.values()) by.clear(); }

  newest(phone: string, target: string) { return this.taps.get(`${phone} ${target}`) ?? -Infinity; }
  tapped(phone: string, target: string, at: number) {
    // An older tap would be refused as late anyway.
    for (const [key, when] of this.taps) if (this.clock() - when > REMOTE_LIMITS.lateMs) this.taps.delete(key);
    this.taps.set(`${phone} ${target}`, at);
  }
}
