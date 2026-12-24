// Read an untrusted web page away from the station's event loop. A hostile page
// (hundreds of thousands of tags, or very deep nesting) can take minutes to
// parse; in a disposable process it can be stopped without interrupting a service.
import { fork, type ForkOptions } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lyricPageLines, lyricPageMetadata } from './lyric-web-page.js';
import { ProductionError } from './production-store.js';

export interface LyricPageContent { lines: string[]; metadata: string[] }
const TIME_LIMIT_MS = 10_000, MAX_ACTIVE = 2;
let active = 0;

export async function readLyricPageContent(html: Buffer, signal?: AbortSignal, timeLimit = TIME_LIMIT_MS): Promise<LyricPageContent> {
  signal?.throwIfAborted();
  if (active >= MAX_ACTIVE) throw new ProductionError(429, 'Other lyrics pages are still being read. Try again in a moment.');
  active++;
  // The page needs none of the station's settings or keys.
  const env = Object.fromEntries(['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR'].flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]));
  const options: ForkOptions & { windowsHide: boolean } = { env, execArgv: [...process.execArgv.filter(value => !value.startsWith('--test') && !value.startsWith('--inspect')), '--max-old-space-size=256'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true };
  const child = fork(fileURLToPath(import.meta.url), ['--lyric-page'], options);
  let timer: NodeJS.Timeout | undefined, abort = () => {};
  try {
    return await new Promise<LyricPageContent>((resolve, reject) => {
      const unreadable = () => reject(new ProductionError(422, 'This page is too complex to read. Open the source or try another result.'));
      abort = () => reject(signal!.reason);
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(unreadable, timeLimit);
      child.once('message', message => resolve(message as LyricPageContent)); child.once('error', unreadable); child.once('exit', unreadable);
      child.send({ html }, error => { if (error) unreadable(); });
    });
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
    child.removeAllListeners(); child.on('error', () => {}); child.kill('SIGKILL'); active--;
  }
}

if (process.send && process.argv[2] === '--lyric-page') process.once('message', (message: { html: Uint8Array }) => {
  const html = Buffer.from(message.html);
  process.send!({ lines: lyricPageLines(html), metadata: lyricPageMetadata(html) } satisfies LyricPageContent);
});
