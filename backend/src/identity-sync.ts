import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DETAIL_LIMITS as most, plainWords } from '../../shared/identity-details.js';
import type { WorkspaceSync } from '../../shared/workspace-settings.js';
import { atomicWriteJson } from './atomic.js';
import { getDb } from './db.js';
import { keptPhoto, photoOf, setPhoto } from './people.js';
import { UNNAMED, type WorkspaceSettingsStore } from './workspace-settings.js';

// The church's logo, name and place, and the owner's own name and photo, follow the account to
// whichever computer it signs in on. Lumen always shows and uses the copy on this computer; the
// account holds the same for the next one. Without internet everything works, and what was changed
// is sent later. How the account decides what is newest: supabase/migrations/*_lumen_identity.sql.

type Field = 'name' | 'location' | 'logo' | 'displayName' | 'photo';
type Picture = 'logo' | 'photo';
interface Owner {
  userId: string; accountId: string;
  /** The church uses this computer. Otherwise someone has only signed in on it. */
  activated: boolean;
}
export interface IdentityAccount {
  /** Installed Lumen, which belongs to an account. */
  readonly managed: boolean;
  /** Who this computer belongs to, while it can prove so online. */
  identityOwner(): Owner | null;
  identityRequest(body: object, signal: AbortSignal): Promise<unknown>;
}

const SOON = 600, MINUTE = 60_000, HOUR = 60 * MINUTE, WAIT = 15_000;
const print = z.string().regex(/^[a-f0-9]{64}$/), time = z.number().finite().nonnegative();
const pair = z.object({ account: print, here: print });
const savedSchema = z.object({
  version: z.literal(1), ownerId: z.string().uuid().nullable(), workspaceId: z.string().uuid().nullable(),
  /** What was here before the first comparison has been offered to the account. */
  offered: z.boolean(),
  /** When something was changed here that the account doesn't have yet. */
  changed: z.object({ name: time, location: time, logo: time, displayName: time, photo: time }).partial(),
  /** The account's pictures, and what they became on this computer. */
  pictures: z.object({ logo: pair, photo: pair }).partial(),
  syncedAt: z.string().datetime().nullable(),
});
type Saved = z.infer<typeof savedSchema>;
const nothing = (ownerId: string | null = null): Saved => ({ version: 1, ownerId, workspaceId: null, offered: false, changed: {}, pictures: {}, syncedAt: null });

const picture = (max: number) => z.object({ hash: print, data: z.string().max(max).optional() }).nullable().optional();
const answerSchema = z.object({
  workspaceId: z.string().uuid().nullable(),
  church: z.object({ name: z.string().min(1).max(most.name), location: z.string().max(most.location), logo: picture(most.logo) }).nullable(),
  person: z.object({ name: z.string().min(1).max(most.displayName).optional(), photo: picture(most.photo) }),
});

const fingerprint = (image: Buffer) => createHash('sha256').update(image).digest('hex');
const same = (a: Buffer | null, b: Buffer | null) => a === b || !!a && !!b && a.equals(b);
const logoOf = ({ logo }: { logo?: string }) => logo ? Buffer.from(logo.slice(logo.indexOf(',') + 1), 'base64') : null;
/** A picture from the account as it goes in here. Undefined: leave the one that is here. */
const arriving = (image: z.infer<ReturnType<typeof picture>>) => image && image.data === undefined ? undefined : image && Buffer.from(image.data!, 'base64');

export class IdentitySync {
  private saved = nothing();
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private soon = false;
  private failures = 0;
  private told?: WorkspaceSync;
  private writes: Promise<void> = Promise.resolve();
  private readonly closing = new AbortController();
  private readonly filename: string;
  private readonly unsubscribe: () => void;

  constructor(private readonly options: {
    directory: string; settings: WorkspaceSettingsStore; account: IdentityAccount;
    /** False while there is known to be no internet. */
    online(): boolean;
    peopleChanged(): void; statusChanged(): void;
  }) {
    this.filename = path.join(options.directory, 'identity-sync.json');
    this.unsubscribe = options.settings.subscribe(({ workspace }, { previous, by }) => by === 'account' ? undefined
      : this.edited(...(['name', 'location', 'logo'] as const).filter(field => (workspace[field] ?? '') !== (previous[field] ?? ''))));
  }
  async load() {
    if (!this.options.account.managed) return;
    try { this.saved = savedSchema.parse(JSON.parse(await fs.readFile(this.filename, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[identity] What the account last had is not known. It is compared again.'); }
  }
  async close() { this.unsubscribe(); clearTimeout(this.timer); this.closing.abort(); await this.running; }

  /** Changes made here that the account doesn't have yet. */
  unsent(): ReadonlySet<string> { return new Set(Object.keys(this.saved.changed)); }
  status(): WorkspaceSync {
    if (!this.options.account.managed) return 'computer';
    if (this.saved.workspaceId && this.saved.offered && !this.unsent().size) return 'account';
    return this.running || this.soon ? 'saving' : 'waiting';
  }
  private tell() { const status = this.status(); if (status !== this.told) { this.told = status; this.options.statusChanged(); } }

  /** One after the other, so the file always ends up with the latest. */
  private save() { const next = this.writes.then(() => atomicWriteJson(this.filename, this.saved)); this.writes = next.catch(() => {}); return next; }
  /** Without its note, a change would be lost to the account's older value after a restart. Another program may
   * hold the file for a moment, as virus scanners on Windows do, so a failure isn't the last word. */
  private async note() {
    for (const pause of [100, 400, 0]) {
      try { return await this.save(); }
      catch (error) { if (pause) await new Promise(next => setTimeout(next, pause)); else console.error('[identity] A change could not be noted:', (error as Error).message); }
    }
  }
  /** Something the account would take now. The church's details have no place before there is a workspace. */
  private sendable() { return Object.keys(this.saved.changed).some(field => this.saved.workspaceId || field === 'displayName' || field === 'photo'); }

  /** Someone changed this here. It is noted on disk first, then sent. */
  async edited(...fields: Field[]) {
    if (!this.options.account.managed || !fields.length) return;
    this.belongs();
    // The account dates a change by when it arrives, and a picture may be on its way for a while. What is changed
    // meanwhile, perhaps to correct just that, counts as made after the latest moment it can still arrive.
    const made = Date.now() + (this.running ? WAIT : 0);
    for (const field of fields) this.saved.changed[field] = Math.max(made, (this.saved.changed[field] ?? 0) + 1);
    await this.note();
    this.failures = 0; this.schedule(SOON); this.tell();
  }
  /** The internet is back, or Lumen has just started. */
  wake() {
    if (!this.options.account.managed) return;
    this.failures = 0;
    if (this.status() !== 'account' || Date.now() - Date.parse(this.saved.syncedAt!) > 10 * MINUTE) void this.sync();
  }
  /** Compares this computer with the account now. It never fails: what can't be sent stays noted. */
  sync(limit = WAIT): Promise<void> {
    this.running ??= this.attempt().finally(() => { this.running = undefined; this.tell(); });
    this.tell();
    return Promise.race([this.running, new Promise<void>(done => { setTimeout(done, limit).unref(); })]);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer); this.soon = ms === SOON;
    // Without internet nothing is tried. wake() goes on from here.
    this.timer = setTimeout(() => { this.soon = false; if (this.options.online()) void this.sync(); else this.tell(); }, ms);
    this.timer.unref();
  }
  /** What another account knew doesn't apply to this one, and this church's details aren't offered to it. */
  private belongs() {
    const owner = this.options.account.identityOwner(), { ownerId } = this.saved;
    if (owner && ownerId && ownerId !== owner.accountId) this.saved = { ...nothing(owner.accountId), offered: true };
    return owner;
  }
  private async attempt() {
    let owner = this.belongs();
    if (!this.options.account.managed || !owner || this.closing.signal.aborted) return;
    clearTimeout(this.timer); this.soon = false;
    try {
      // Again when something was changed or the computer was activated meanwhile, so whoever waits for this has everything sent.
      let rounds = 0;
      do { await this.exchange(owner); owner = this.options.account.identityOwner(); }
      while (owner && (this.sendable() || owner.activated && !this.saved.offered) && ++rounds < 3);
      this.failures = 0; this.schedule(this.sendable() ? SOON : HOUR);
    } catch (error) {
      if (this.closing.signal.aborted) return;
      if (!this.failures) console.warn('[identity] The account was not reached:', (error as Error).message.slice(0, 200));
      this.schedule(Math.min(HOUR, 15_000 * 2 ** this.failures++));
    }
  }

  private async local({ userId }: Owner) {
    const { workspace } = await this.options.settings.read();
    const { username, display_name: displayName } = getDb().prepare('SELECT username, display_name FROM users WHERE id = ?').get(userId) as { username: string; display_name: string };
    return { workspace, username, displayName, photo: photoOf(userId)?.image ?? null, logo: logoOf(workspace) };
  }
  private describe({ activated }: Owner, here: Awaited<ReturnType<IdentitySync['local']>>, sent: Saved['changed']) {
    const { workspaceId, offered, pictures } = this.saved, now = Date.now();
    const have = (field: Picture) => here[field] && (pictures[field]?.here === fingerprint(here[field]) ? pictures[field].account : fingerprint(here[field]));
    // Before the first comparison nobody knows when these were chosen: they only fill gaps, and only
    // from the computer in use. One that was put away long ago may still have an old name.
    const change = (field: Field, value: string | null, gap = !!value) => sent[field] !== undefined ? { value, age: Math.max(0, now - sent[field]) } : activated && !offered && gap ? { value, age: null } : undefined;
    const name = here.workspace.name === UNNAMED ? '' : plainWords(here.workspace.name), person = plainWords(here.displayName);
    return { ...(workspaceId ? { workspaceId } : {}), have: { logo: have('logo') ?? undefined, photo: have('photo') ?? undefined },
      church: { name: name ? change('name', name) : undefined, location: change('location', plainWords(here.workspace.location)), logo: change('logo', here.logo?.toString('base64') ?? null) },
      // Signing in names a new user after their email. That is no choice of theirs.
      person: { name: person ? change('displayName', person, person !== here.username.split('@')[0]) : undefined, photo: change('photo', here.photo?.toString('base64') ?? null) } };
  }
  /** One question and its answer. */
  private async exchange(owner: Owner) {
    const sent = { ...this.saved.changed };
    const { workspaceId, church, person } = answerSchema.parse(await this.options.account.identityRequest(this.describe(owner, await this.local(owner), sent),
      AbortSignal.any([this.closing.signal, AbortSignal.timeout(WAIT)])));
    // Whatever was changed here while the account answered is newer than its answer.
    const mine = (field: Field) => this.saved.changed[field] !== sent[field];
    const logo = church ? arriving(church.logo) : undefined, sentPhoto = arriving(person.photo), photo = sentPhoto && await keptPhoto(sentPhoto);
    if (church) await this.options.settings.adopt(workspace => {
      const next = { name: mine('name') ? workspace.name : church.name, location: mine('location') ? workspace.location : church.location,
        ...(logo === undefined || mine('logo') || same(logo, logoOf(workspace)) ? {} : { logo: logo ? `data:image/png;base64,${logo.toString('base64')}` : '' }) };
      return next.name !== workspace.name || next.location !== workspace.location || 'logo' in next ? next : null;
    });
    const here = await this.local(owner);
    const renamed = !!person.name && person.name !== here.displayName && !mine('displayName'), pictured = photo !== undefined && !same(photo, here.photo) && !mine('photo');
    if (renamed) getDb().prepare('UPDATE users SET display_name = ? WHERE id = ?').run(person.name, owner.userId);
    if (pictured) setPhoto(owner.userId, photo!);
    if (renamed || pictured) this.options.peopleChanged();

    const now = await this.local(owner), taken = (field: Field) => !mine(field) && (!!church || field === 'displayName' || field === 'photo');
    const match = (field: Picture, account: { hash: string } | null | undefined) => account && now[field] && !mine(field) ? { account: account.hash, here: fingerprint(now[field]) } : undefined;
    const pictures = { logo: match('logo', church?.logo), photo: match('photo', person.photo) };
    const changed = Object.fromEntries((Object.entries(this.saved.changed) as [Field, number][]).filter(([field]) => !taken(field)));
    this.saved = { version: 1, ownerId: owner.accountId, workspaceId, offered: this.saved.offered || owner.activated && !!workspaceId, changed, pictures, syncedAt: new Date().toISOString() };
    await this.save();
  }
}
