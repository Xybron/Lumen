import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { guard } from './guard.js';

// The door's own files. Only this account can read them, and each is there whole or not at all.

const MOST_BYTES = 4 * 1024 * 1024;
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code ?? '';
/** On Windows a virus scanner or a backup can have a file open for a moment. */
async function patiently<T>(run: () => Promise<T>): Promise<T> {
  for (const ms of process.platform === 'win32' ? [50, 100, 250, 500] : []) {
    try { return await run(); } catch (error) { if (!['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error))) throw error; }
    await new Promise(resolve => { setTimeout(resolve, ms); });
  }
  return run();
}

export async function privateFolder(directory: string) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error('The folder for remote links is not a folder.');
  await fs.chmod(directory, 0o700);
}
/** Null when there is no such file. */
export async function readPrivate(file: string): Promise<string | null> {
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.size > MOST_BYTES) return '';
    return await patiently(() => fs.readFile(file, 'utf8'));
  } catch (error) { if (codeOf(error) === 'ENOENT') return null; throw error; }
}
export async function writePrivate(file: string, text: string) {
  const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
    await patiently(() => fs.rename(temporary, file));
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}
/** Never deleted or written over: someone may still want to look at it. */
export async function setAside(file: string) {
  const { dir, name, ext } = path.parse(file);
  await patiently(() => fs.rename(file, path.join(dir, `${name}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}${ext}`)));
}

/** Until a save works again. */
const AGAIN_MS = 10_000;
/** Keeps one file the same as what is in memory, one save at a time. A save that failed is tried again until it works. */
export class SavedFile {
  /** The last save failed, so the disk has less than what is in memory. */
  failed = false;
  private running: Promise<unknown> = Promise.resolve();
  private next: Promise<boolean> | null = null;
  private timer: NodeJS.Timeout | undefined; private within = Infinity;
  private readonly news: () => void;
  constructor(private readonly file: string, private readonly text: () => string, news: () => void) { this.news = guard('news about saving', news); }
  /** Saves within this time. */
  soon(ms: number) {
    if (ms >= this.within) return;
    clearTimeout(this.timer); this.within = ms;
    this.timer = setTimeout(() => { void this.now(); }, ms); this.timer.unref();
  }
  /** True when everything of this moment is on the disk. Never rejects. */
  now(): Promise<boolean> {
    this.rest();
    if (this.next) return this.next;
    const mine = this.next = this.running.then(async () => {
      this.next = null;
      const before = this.failed;
      try { await writePrivate(this.file, this.text()); this.failed = false; }
      catch (error) {
        this.failed = true; this.soon(AGAIN_MS);
        if (!before) console.error('[remote] Saving failed. It is tried again until it works:', codeOf(error) || error);
      }
      if (this.failed !== before) this.news();
      return !this.failed;
    });
    this.running = mine;
    return mine;
  }
  private rest() { clearTimeout(this.timer); this.within = Infinity; }
  /** Saves what still waits. */
  async close() { if (this.within !== Infinity) void this.now(); await this.running; this.rest(); }
}
