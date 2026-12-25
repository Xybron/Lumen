import { randomBytes, randomInt } from 'node:crypto';
import { REMOTE_LIMITS } from '../../../shared/remote-control.js';
import { ProductionError } from '../production-store.js';

// Phones that aren't in yet, and what was said to them. All of it is by link and token, so a reload, a second
// tab or a lost connection goes on where it was, and someone who was refused can't get a new card that way.

const KEPT_MS = 10 * 60_000, DENIED_MS = 30_000, DENIALS = 3;

export interface Asking {
  readonly link: string; readonly hash: string;
  name: string; device: string;
  /** What was typed, on a link for chosen people. */
  address?: string;
  /** A code can't help here, so the computer is asked. */
  desk: boolean;
  /** code: the code screen. waiting: a card at the computer. left: the phone went away, and its card with it. */
  at: 'code' | 'waiting' | 'left' | 'declined' | 'unanswered';
  id: string; number: number; askedAt: number;
  denials: number;
  /** When it may ask once more. Null when that won't help. */
  again: number | null;
  until: number;
}

export class JoinRequests {
  private readonly all = new Map<string, Asking>();
  private readonly answered = new Map<string, number>();
  private readonly denied = new Map<string, { count: number; until: number; untilTime: number }>();
  /** When a number may be shown again. Two people must never look at the same one. */
  private readonly numbers = new Map<number, number>();
  constructor(private readonly clock: () => number, private readonly now: () => number) {}

  of(link: string, hash: string) {
    const asking = this.all.get(`${link} ${hash}`);
    return asking && (this.clock() < asking.until || asking.at === 'waiting') ? asking : null;
  }
  /** Someone typed an address. It is fixed once there is a card. */
  note(link: string, hash: string, who: { name: string; device: string; address: string; desk: boolean }) {
    const asking = this.of(link, hash) ?? this.start(link, hash);
    return Object.assign(asking, who, { at: 'code', until: this.clock() + KEPT_MS });
  }
  private start(link: string, hash: string) {
    const asking: Asking = { link, hash, name: '', device: '', desk: false, at: 'code', id: '', number: 0, askedAt: 0, denials: 0, again: null, until: this.clock() + KEPT_MS };
    this.all.set(`${link} ${hash}`, asking);
    return asking;
  }
  /** A card at the computer. Null when too many are waiting, or when this link has to be left alone for a while. */
  ask(link: string, hash: string, who: { name: string; device: string }): Asking | null {
    const known = this.of(link, hash);
    if (known?.at === 'left') { known.at = 'waiting'; return known; }
    const open = [...this.all.values()].filter(asking => asking.at === 'waiting' || asking.at === 'left');
    if (this.quietUntil(link) || open.length >= REMOTE_LIMITS.waitingAll || open.filter(asking => asking.link === link).length >= REMOTE_LIMITS.waiting) return null;
    return Object.assign(known ?? this.start(link, hash), who, { at: 'waiting', id: randomBytes(9).toString('base64url'), number: this.pick(), askedAt: this.now(), until: this.clock() + KEPT_MS });
  }
  private pick() {
    const now = this.clock(), all = Array.from({ length: 90 }, (_, index) => index + 10), free = all.filter(number => (this.numbers.get(number) ?? 0) <= now);
    // With more people than numbers in ten minutes, the one that was used longest ago comes again.
    const number = free.length ? free[randomInt(free.length)] : all.sort((a, b) => this.numbers.get(a)! - this.numbers.get(b)!)[0];
    this.numbers.set(number, Infinity);
    return number;
  }
  /** The card is gone from the computer. */
  private close(asking: Asking) { this.numbers.set(asking.number, this.clock() + KEPT_MS); this.answered.set(asking.id, this.clock() + KEPT_MS); }

  /** The first answer counts. */
  answer(id: string, allow: boolean, first: (asking: Asking) => void) {
    const asking = this.waiting.find(asking => asking.id === id), now = this.clock();
    if (!asking) throw this.answered.has(id) ? new ProductionError(409, 'This phone isn’t waiting any more.') : new ProductionError(404, 'This request isn’t there any more.');
    first(asking);
    this.close(asking);
    if (allow) { this.all.delete(`${asking.link} ${asking.hash}`); this.denied.delete(asking.link); return asking; }
    Object.assign(asking, { at: 'declined', again: ++asking.denials < DENIALS ? now + DENIED_MS : null, until: now + KEPT_MS });
    const count = (this.denied.get(asking.link)?.count ?? 0) + 1, quiet = count >= DENIALS;
    this.denied.set(asking.link, { count: quiet ? 0 : count, until: quiet ? now + KEPT_MS : 0, untilTime: this.now() + KEPT_MS });
    return asking;
  }
  /** The phone is in, or says it has gone. A card it leaves behind still counts, or anyone could make cards without end. */
  done(link: string, hash: string, left = false) {
    const asking = this.of(link, hash);
    if (left && asking?.at === 'waiting') { asking.at = 'left'; return; }
    if (asking?.at === 'waiting' || asking?.at === 'left') this.close(asking);
    if (!left) this.all.delete(`${link} ${hash}`);
  }
  /** Nobody can use this link any more. */
  drop(link: string) { for (const asking of [...this.all.values()]) if (asking.link === link) this.done(link, asking.hash); this.denied.delete(link); }
  /** Requests nobody answered in time. */
  sweep() {
    const now = this.clock(), over: Asking[] = [];
    for (const [key, asking] of this.all) {
      if (now < asking.until) continue;
      if (asking.at === 'waiting' || asking.at === 'left') this.close(asking);
      if (asking.at === 'waiting') { Object.assign(asking, { at: 'unanswered', again: now, until: now + KEPT_MS }); over.push(asking); } else this.all.delete(key);
    }
    for (const [id, until] of this.answered) if (now >= until) this.answered.delete(id);
    return over;
  }

  /** The cards at the computer, the one that waits longest first. */
  get waiting() { return [...this.all.values()].filter(asking => asking.at === 'waiting').sort((a, b) => a.askedAt - b.askedAt); }
  /** Links that someone was told something about. */
  get links() { return new Set([...this.all.values()].map(asking => asking.link)); }
  /** Someone kept asking and was denied. The time of day until which nobody new can ask, or null. */
  quietUntil(link: string) { const denied = this.denied.get(link); return denied && this.clock() < denied.until ? denied.untilTime : null; }
  calm(link: string) { this.denied.delete(link); }
}
