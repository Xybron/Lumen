import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { remoteAreasOf, remoteEndsAt, REMOTE_LIMITS } from '../../../shared/remote-control.js';
import type { RemoteArea, RemoteEnd, RemoteKeep, RemoteLink, RemoteLinkChange, RemoteLinkInput } from '../../../shared/remote-control.js';
import { createLinkSecret, toBase64Url } from '../../../shared/remote-link.js';
import { ProductionError } from '../production-store.js';
import { privateFolder, readPrivate, SavedFile, setAside } from './files.js';

// The links, and the phones each of them knows. What is in memory counts: the file follows.

/** Secrets and tokens are only compared, and phones only known, by this. */
export const digest = (text: string) => createHash('sha256').update(text).digest('base64url');
const same = (a: string, b: string) => { const one = Buffer.from(a), two = Buffer.from(b); return one.length === two.length && timingSafeEqual(one, two); };
/** What other phones, the desk and the desktop call a phone. The same on every link. */
export const phoneIdOf = ({ hash }: { hash: string }) => hash.slice(0, 12);

const OLDER = 10, REMOVED = 100, JOINS_MS = 2000, SEEN_MS = 4 * 60_000, STAY_MS = 14 * 86_400_000;
const time = z.number().finite().nonnegative();
const phoneSchema = z.object({
  hash: z.string().length(43), name: z.string(), device: z.string(), email: z.string().optional(), letIn: z.enum(['operator', 'code', 'open']), joinedAt: time, seenAt: time,
});
const linkSchema = z.object({
  id: z.string().min(1), secret: z.string().length(22), older: z.array(z.string()), maker: z.string(),
  // An area of a later version is left out here, never a reason to lose the links.
  name: z.string(), areas: z.union([z.literal('all'), z.array(z.string()).transform(areas => remoteAreasOf(areas as RemoteArea[]))]),
  who: z.enum(['link', 'people']), people: z.array(z.string()), ask: z.boolean(), until: z.enum(['today', 'week', 'off']),
  on: z.boolean(), endsAt: time.nullable(), createdAt: time, usedAt: time.nullable(),
  phones: z.array(phoneSchema), removed: z.array(z.object({ hash: z.string(), at: time })),
});
/** `station` is the key these links were made with. `overAt`: when the last link was turned off or deleted. */
const savedSchema = z.object({ version: z.literal(1), station: z.string().nullable(), overAt: time.nullable(), askAgainBefore: time, links: z.array(linkSchema) });
export type KnownPhone = z.infer<typeof phoneSchema>;
export type StoredLink = z.infer<typeof linkSchema>;

const wider = (a: StoredLink, b: StoredLink) => remoteAreasOf(b.areas).some(area => !remoteAreasOf(a.areas).includes(area))
  || (b.endsAt ?? Infinity) > (a.endsAt ?? Infinity)
  || (b.who === 'link' ? a.who === 'people' || a.ask && !b.ask : a.who === 'people' && b.people.some(address => !a.people.includes(address)));

export class LinkStore {
  links: StoredLink[] = [];
  station: string | null = null;
  /** Phones that joined before this have to be allowed again. The cloud says so if the phone page was ever tampered with,
   * and starting again without internet doesn't undo it. */
  askAgainBefore = 0;
  /** The file was damaged and set aside, and nothing was saved since. */
  private damaged = false;
  /** Not read yet, or it can't be read now. Such a file is never written over. */
  unread = true;
  private overAt: number | null = null;
  private readonly file: string; private readonly saved: SavedFile;
  constructor(private readonly options: { directory: string; now(): number; allowed(userId: string): boolean; assertPlan(): void; news(): void }) {
    this.file = path.join(options.directory, 'links.json');
    this.saved = new SavedFile(this.file, () => JSON.stringify({ version: 1, station: this.station, overAt: this.overAt, askAgainBefore: this.askAgainBefore, links: this.links }, null, 2), options.news);
  }
  /** Once, and again while it doesn't work. Never throws: the station starts without links. */
  async load() {
    if (!this.unread) return;
    try {
      await privateFolder(this.options.directory);
      const text = await readPrivate(this.file);
      let value: unknown = null; try { value = JSON.parse(text ?? 'null'); } catch { /* Damaged, as below. */ }
      const { data } = savedSchema.safeParse(value);
      if (data) { this.links = data.links; this.station = data.station; this.overAt = data.overAt; this.askAgainBefore = data.askAgainBefore; }
      else if (text !== null) { await setAside(this.file); this.damaged = true; console.error('[remote] The file with the links was damaged. It was set aside.'); }
      this.unread = false;
    } catch (error) { console.error('[remote] The links can’t be read now:', (error as NodeJS.ErrnoException).code ?? 'unknown'); }
  }
  /** What is on the disk isn't what the operator sees. */
  get trouble() { return this.unread || this.damaged || this.saved.failed; }
  async save() {
    if (this.unread) return false;
    const done = await this.saved.now();
    if (done) this.damaged = false;
    return done;
  }
  private soon(ms: number) { if (!this.unread) this.saved.soon(ms); }
  close() { return this.saved.close(); }

  // ── Which link, and who may stay ──────────────────────────────────────────
  /** `old`: a secret from before the link was replaced. */
  find(secret: string): { link: StoredLink; old: boolean } | null {
    const hash = digest(secret);
    let found: { link: StoredLink; old: boolean } | null = null;
    for (const link of this.links) for (const [index, known] of [digest(link.secret), ...link.older].entries()) if (same(hash, known)) found = { link, old: index > 0 };
    return found;
  }
  get(id: string) {
    const link = this.links.find(link => link.id === id);
    if (!link) throw new ProductionError(404, 'This link isn’t there any more.');
    return link;
  }
  private past({ endsAt }: StoredLink) { return endsAt !== null && this.options.now() >= endsAt; }
  /** Why nobody can use this link now. */
  over(link: StoredLink): 'ended' | 'expired' | null {
    return !link.on || !this.options.allowed(link.maker) ? 'ended' : this.past(link) ? 'expired' : null;
  }
  state(link: StoredLink): RemoteLink['state'] { const over = this.over(link); return over === 'ended' ? 'off' : over ?? 'on'; }
  /** The one rule for who may stay. It says why this phone has to go, or null. */
  mustGo(link: StoredLink, phone: KnownPhone): RemoteEnd | null {
    const over = this.over(link);
    if (over) return over;
    if (!link.phones.includes(phone) || phone.joinedAt < this.askAgainBefore) return 'removed';
    return link.who === 'link' || phone.letIn === 'operator' || phone.email && link.people.includes(phone.email) ? null : 'removed';
  }
  phone(link: StoredLink, hash: string) {
    const phone = link.phones.find(phone => phone.hash === hash);
    return phone && this.options.now() - phone.seenAt < REMOTE_LIMITS.forgetMs ? phone : null;
  }
  wasRemoved(link: StoredLink, hash: string) { return link.removed.some(phone => phone.hash === hash); }
  /** Stay in reach while a link is on, and for a while after, so that whoever opens it hears that it ended. */
  get wanted() {
    if (this.links.some(link => link.on && !this.past(link))) return true;
    const last = Math.max(this.overAt ?? -Infinity, ...this.links.map(link => link.on && link.endsAt || -Infinity));
    return this.options.now() - last < STAY_MS;
  }

  // ── Phones ────────────────────────────────────────────────────────────────
  join(link: StoredLink, { hash, name, device, letIn, email }: Pick<KnownPhone, 'hash' | 'name' | 'device' | 'letIn' | 'email'>) {
    const at = this.options.now(), phone: KnownPhone = { hash, name, device, ...(email && { email }), letIn, joinedAt: at, seenAt: at };
    link.removed = link.removed.filter(other => other.hash !== hash);
    // The one away longest makes room.
    link.phones = [...link.phones.filter(other => other.hash !== hash && at - other.seenAt < REMOTE_LIMITS.forgetMs).sort((a, b) => b.seenAt - a.seenAt).slice(0, REMOTE_LIMITS.known - 1), phone];
    this.soon(JOINS_MS);
    return phone;
  }
  seen(link: StoredLink, phone: KnownPhone) { link.usedAt = phone.seenAt = this.options.now(); this.soon(SEEN_MS); }
  forget(link: StoredLink, phone: KnownPhone) { link.phones = link.phones.filter(other => other !== phone); this.soon(JOINS_MS); }
  /** It has to be allowed again, also when the link asks nobody else. */
  remove(link: StoredLink, phone: KnownPhone) {
    this.forget(link, phone);
    link.removed = [{ hash: phone.hash, at: this.options.now() }, ...link.removed].slice(0, REMOVED);
  }

  // ── What the operator does ────────────────────────────────────────────────
  async create(input: RemoteLinkInput, maker: string) {
    this.options.assertPlan();
    if (this.links.length >= REMOTE_LIMITS.links) throw new ProductionError(409, `This computer can have ${REMOTE_LIMITS.links} links. Delete one you no longer need first.`);
    const at = this.options.now();
    const link: StoredLink = { id: randomBytes(9).toString('base64url'), secret: toBase64Url(createLinkSecret()), older: [], maker, ...input, on: true, endsAt: remoteEndsAt(input.until, at), createdAt: at, usedAt: null, phones: [], removed: [] };
    this.links.push(link);
    if (await this.save()) return;
    // An address that is gone after a restart must never be shared.
    link.on = false; this.links = this.links.filter(other => other !== link);
    throw new ProductionError(503, 'The link could not be saved. Check that this computer has free space, then try again.');
  }
  change(link: StoredLink, { on, phones, quiet: _, ...set }: RemoteLinkChange, by: string) {
    const at = this.options.now(), next = { ...link, ...set, on: on ?? link.on };
    if (set.until || on && this.past(link)) next.endsAt = remoteEndsAt(next.until, at);
    // The account that made it may be gone. Whoever turns it on answers for it from now on.
    if (on && !this.options.allowed(link.maker)) next.maker = by;
    if (!this.over(next) && (this.over(link) || wider(link, next))) this.options.assertPlan();
    const settle = this.unasked(next.who === 'people' ? link : null, phones);
    if (link.on && !next.on) this.overAt = at;
    Object.assign(link, next); settle();
  }
  /** A new address. The old one keeps working for phones that are in, and for nobody else. */
  replace(link: StoredLink, phones?: RemoteKeep) {
    const settle = this.unasked(link, phones);
    link.older = [digest(link.secret), ...link.older].slice(0, OLDER); link.secret = toBase64Url(createLinkSecret()); settle();
  }
  /** Phones that nobody was asked about are never put out, or kept, without a word. */
  private unasked(link: StoredLink | null, phones?: RemoteKeep) {
    const open = link?.phones.filter(phone => phone.letIn === 'open') ?? [];
    if (open.length && !phones) throw new ProductionError(409, open.length === 1 ? 'A phone came in without being asked. Keep it or remove it.' : `${open.length} phones came in without being asked. Keep them or remove them.`);
    return () => { for (const phone of open) if (phones === 'keep') phone.letIn = 'operator'; else this.remove(link!, phone); };
  }
  delete(link: StoredLink) {
    if (link.on) this.overAt = this.options.now();
    link.on = false; this.links = this.links.filter(other => other !== link);
  }
  /** True when one was on. */
  turnOff() {
    const on = this.links.filter(link => link.on);
    for (const link of on) link.on = false;
    if (on.length) this.overAt = this.options.now();
    return on.length > 0;
  }
  /** The old addresses lead nowhere any more, so nobody needs to hear about them either. This time a file that
   * can't be read is written over as well: what is in it has ended too. */
  clear() { for (const link of this.links) link.on = false; this.links = []; this.overAt = null; this.unread = false; }
}
