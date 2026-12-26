import sharp from './safe-sharp.js';
import fs from 'node:fs/promises';
import { constants, realpathSync, type Stats } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSession, type SessionUser } from './auth.js';
import type { StationWorkspace } from '../../shared/workspace.js';
import type { ChurchWorkspaceProfile, WorkspaceSettingsData, WorkspaceSettingsSnapshot, WorkspaceSettingsUpdate, WorkspaceSync } from '../../shared/workspace-settings.js';

/** What a church is called here until it has a name. */
export const UNNAMED = 'Church workspace';

const name = z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]*$/);
const location = z.string().trim().max(120).regex(/^[^\u0000-\u001f\u007f]*$/);
const logo = z.string().max(600000).regex(/^(?:data:image\/png;base64,[A-Za-z0-9+/=]+)?$/);
const updateSchema = z.object({ revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), name, location, logo: logo.optional() }).strict();
const storedSchema = z.object({
  version: z.literal(1),
  workspace: z.object({
    id: z.string().uuid(), name, location, logo: logo.optional(), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    updatedAt: z.string().datetime(), mode: z.enum(['local', 'provisioned']),
  }).strict(),
  license: z.object({
    workspaceId: z.string().uuid(), scope: z.literal('church-workspace'),
    status: z.literal('not-activated'), activationAvailable: z.literal(false),
  }).strict(),
}).strict();
type StoredSettings = z.infer<typeof storedSchema>;
/** `account`: it came from the church's account, so it isn't news for it. */
type Listener = (data: WorkspaceSettingsData, change: { previous: ChurchWorkspaceProfile; by: 'person' | 'account' }) => void | Promise<void>;
const LIMIT = 700000;
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;
const privateFile = (stat: Stats) => stat.isFile() && stat.nlink === 1
  && (process.platform === 'win32' || (stat.mode & 0o077) === 0) && (!process.getuid || stat.uid === process.getuid());
const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;

export class WorkspaceSettingsError extends Error {
  constructor(message: string, readonly status = 500) { super(message); }
}

/** Optional settings are kept outside immutable workspace.json and production
 * stores. Corruption fails this settings surface only, never station startup.
 * No internet request, account transition or license timer gates local access. */
export class WorkspaceSettingsStore {
  private readonly filename: string;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<Listener>();
  /** Hears every saved change before whoever made it does. It must not read or save here itself. Returns how to stop. */
  subscribe(listener: Listener) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  constructor(private readonly directory: string, private readonly identity: StationWorkspace) {
    this.filename = path.join(directory, 'workspace-settings.json');
  }

  private serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  private defaults(): StoredSettings {
    return { version: 1, workspace: { id: this.identity.id, name: UNNAMED, location: '', revision: 0,
      updatedAt: this.identity.createdAt, mode: this.identity.mode },
      license: { workspaceId: this.identity.id, scope: 'church-workspace', status: 'not-activated', activationAvailable: false } };
  }

  private async readStored(): Promise<StoredSettings | null> {
    let handle;
    try {
      const before = await fs.lstat(this.filename);
      if (!privateFile(before) || before.size > LIMIT) throw new Error('Unsafe settings file');
      handle = await fs.open(this.filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const stat = await handle.stat();
      if (!privateFile(stat) || !sameFile(before, stat) || stat.size > LIMIT) throw new Error('Unsafe settings file');
      const buffer = Buffer.alloc(LIMIT + 1), { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > LIMIT) throw new Error('Settings file is too large');
      const current = await fs.lstat(this.filename);
      if (!privateFile(current) || !sameFile(current, stat)) throw new Error('Settings file changed');
      const stored = storedSchema.parse(JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')));
      if (stored.workspace.id !== this.identity.id || stored.workspace.mode !== this.identity.mode
        || stored.license.workspaceId !== this.identity.id) throw new Error('Different workspace');
      return stored;
    } catch (error) {
      if (code(error) === 'ENOENT' && !handle) return null;
      throw new WorkspaceSettingsError('Workspace settings could not be read safely. Existing files are preserved; local production remains available.');
    } finally { await handle?.close(); }
  }

  private async writeStored(value: StoredSettings, create: boolean): Promise<void> {
    const temporary = `${this.filename}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
    let handle;
    try {
      const directory = await fs.lstat(this.directory);
      if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Unsafe directory');
      handle = await fs.open(temporary, 'wx', 0o600);
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
      await handle.sync(); await handle.close(); handle = undefined;
      if (create) {
        // First read creates exactly one complete workspace-scoped record.
        // Another initializer wins without having its settings overwritten.
        try { await fs.link(temporary, this.filename); }
        catch (error) { if (code(error) !== 'EEXIST') throw error; }
      } else {
        // Recheck the destination before replacing it; never follow symlinks or
        // overwrite a malformed, missing, or foreign workspace record.
        const previous = await this.readStored();
        if (!previous || previous.workspace.revision !== value.workspace.revision - 1) {
          throw new WorkspaceSettingsError('Workspace settings changed. Reload them before saving.', 409);
        }
        await fs.rename(temporary, this.filename);
      }
    } catch (error) {
      if (error instanceof WorkspaceSettingsError) throw error;
      throw new WorkspaceSettingsError('Workspace settings could not be saved. Your previous settings and local production are unchanged.');
    } finally { await handle?.close(); await fs.unlink(temporary).catch(() => {}); }
  }

  private async load(): Promise<StoredSettings> {
    const stored = await this.readStored();
    if (stored) return stored;
    await this.writeStored(this.defaults(), true);
    const created = await this.readStored();
    if (!created) throw new WorkspaceSettingsError('Workspace settings could not be loaded. Local production remains available.');
    return created;
  }

  read(): Promise<WorkspaceSettingsData> {
    return this.serialized(async () => { const { workspace, license } = await this.load(); return { workspace, license }; });
  }

  /** Someone's own change. It fails when anything was saved since the revision they saw. */
  update(input: unknown): Promise<WorkspaceSettingsData> {
    return this.serialized(async () => this.change(await this.load(), input, 'person'));
  }
  /** Takes over what the church's account says. `given` is asked with what is here by then, so this
   * can't collide with a save from just before. Null leaves everything as it is. */
  adopt(given: (workspace: ChurchWorkspaceProfile) => Partial<Omit<WorkspaceSettingsUpdate, 'revision'>> | null): Promise<WorkspaceSettingsData> {
    return this.serialized(async () => {
      const previous = await this.load(), { revision, name, location } = previous.workspace, next = given(previous.workspace);
      return next ? this.change(previous, { revision, name, location, ...next }, 'account') : { workspace: previous.workspace, license: previous.license };
    });
  }

  private async change(previous: StoredSettings, input: unknown, by: 'person' | 'account'): Promise<WorkspaceSettingsData> {
    const parsed = updateSchema.safeParse(input);
    if (!parsed.success) throw new WorkspaceSettingsError('Enter a church name of 1–80 characters and a location of up to 120 characters.', 400);
    const update: WorkspaceSettingsUpdate = parsed.data;
    if (previous.workspace.revision !== update.revision) throw new WorkspaceSettingsError('Workspace settings changed. Reload them before saving.', 409);
    let normalizedLogo=previous.workspace.logo;
    if(update.logo!==undefined){
      if(!update.logo)normalizedLogo='';
      else try{
        const png=await sharp(Buffer.from(update.logo.split(',')[1],'base64'),{limitInputPixels:4000000,animated:false}).rotate().resize({width:384,height:192,fit:'inside',withoutEnlargement:true}).png().toBuffer();
        normalizedLogo=`data:image/png;base64,${png.toString('base64')}`;
        if(normalizedLogo.length>600000)throw Error();
      }catch{throw new WorkspaceSettingsError('Choose a PNG logo with a valid image, up to 4 megapixels.',400);}
    }
    const next: StoredSettings = { ...previous, workspace: { ...previous.workspace, name: update.name, location: update.location, ...(normalizedLogo===undefined?{}:{logo:normalizedLogo}),
      revision: previous.workspace.revision + 1, updatedAt: new Date().toISOString() } };
    await this.writeStored(next, false);
    const saved = { workspace: next.workspace, license: next.license };
    for (const listener of this.listeners) try { await listener(saved, { previous: previous.workspace, by }); } catch (error) { console.error('[workspace settings] A listener failed:', error); }
    return saved;
  }
}

const stores = new Map<string, WorkspaceSettingsStore>();
/** The one store of a station folder, so whoever changes it, everyone here hears about it. A link to the folder leads to the same one. */
export function workspaceSettings(directory: string, workspace: StationWorkspace): WorkspaceSettingsStore {
  let folder = path.resolve(directory);
  try { folder = realpathSync.native(folder); } catch { /* It isn't there yet. */ }
  const key = `${folder}\0${workspace.id}`;
  let store = stores.get(key);
  if (!store) stores.set(key, store = new WorkspaceSettingsStore(directory, workspace));
  return store;
}

/** `sync` says whether the church's account has the same details. */
export function createWorkspaceSettingsRouter(directory: string, workspace: StationWorkspace, sync: () => WorkspaceSync = () => 'computer'): Router {
  const router = Router(), store = workspaceSettings(directory, workspace);
  router.use('/settings/workspace', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  const snapshot = (data: WorkspaceSettingsData, req: Request): WorkspaceSettingsSnapshot => ({ ...data, sync: sync(),
    access: { canManageWorkspace: (req as Request & { user: SessionUser }).user.isAdmin, localAccounts: true } });
  router.get('/settings/workspace', requireSession, async (req, res) => {
    try { res.json(snapshot(await store.read(), req)); }
    catch (error) { const failure = error as WorkspaceSettingsError; res.status(failure.status ?? 500).json({ error: failure.message }); }
  });
  router.patch('/settings/workspace', requireAdmin, async (req, res) => {
    try { res.json(snapshot(await store.update(req.body), req)); }
    catch (error) { const failure = error as WorkspaceSettingsError; res.status(failure.status ?? 500).json({ error: failure.message }); }
  });
  return router;
}
