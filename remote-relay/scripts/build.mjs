import { realpathSync } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Copies the built phone page into ./dist and writes what browsers may do with it at this one address.
//   node scripts/build.mjs https://remote.lumenlive.app [folder with the built page]

const root = fileURLToPath(new URL('../', import.meta.url));
/** Whether node was asked to run this very file, also through a link to its folder. Otherwise it would do nothing and look fine. @param {string} url */
export const isMain = url => !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(url);

/** The address people open, or an error. Plain http is for this computer only. @param {string | undefined} value */
export function pageOrigin(value) {
  let url;
  try { url = new URL(value ?? ''); } catch { /* Said below. */ }
  if (!url || url.origin !== value || url.protocol !== 'https:' && !['http://localhost', 'http://127.0.0.1'].includes(`${url.protocol}//${url.hostname}`)) {
    throw new Error('Say which address the page is for, without anything after the name: https://remote.lumenlive.app');
  }
  return url.origin;
}

/** dist/_headers: Cloudflare adds these to every file. Answers from the Worker have their own. @param {string} origin */
export function headersFor(origin) {
  const socket = pageOrigin(origin).replace(/^http/, 'ws');
  const policy = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self'",
    // The socket's address is written out for browsers that don't count it as 'self'. http: is for one request to the
    // computer in the building, which makes Android ask about nearby devices. Browsers still block other http addresses.
    `connect-src 'self' ${socket} http:`,
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ];
  return `/*
  Content-Security-Policy: ${policy.join('; ')}
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cache-Control: public, max-age=0, must-revalidate, no-transform
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable, no-transform
`;
}

/** Source maps aren't needed there, and the last group means something to Cloudflare. */
const LEFT_OUT = /^\.|\.map$|^_(?:headers|redirects|worker\.js|routes\.json)$/;
/** The policy stops these without a word, and the page with them. */
const INLINE = /<script(?![^>]*\ssrc=)[^>]*>|<style[\s>]|<[a-z][^>]*\s(?:style|on[a-z]+)\s*=/i;

/** @param {{ origin: string, from?: string, to?: string }} options @returns {Promise<string[]>} The files, for people to look at. */
export async function build({ origin, from = path.join(root, '../frontend/dist/phone'), to = path.join(root, 'dist') }) {
  const headers = headersFor(origin), page = await readFile(path.join(from, 'index.html'), 'utf8').catch(() => null);
  if (page === null) throw new Error(`There is no index.html in ${from}. Build the phone page first.`);
  if (INLINE.test(page)) throw new Error('index.html has a script or a style written into it. Its own policy forbids that: move it into a file.');
  await rm(to, { recursive: true, force: true }); await mkdir(to, { recursive: true });
  for (const name of await readdir(from)) if (!LEFT_OUT.test(name)) {
    await cp(path.join(from, name), path.join(to, name), { recursive: true, filter: async source => !LEFT_OUT.test(path.basename(source)) && !(await lstat(source)).isSymbolicLink() });
  }
  await writeFile(path.join(to, '_headers'), headers);
  return (await readdir(to, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => path.relative(to, path.join(entry.parentPath, entry.name))).sort();
}

if (isMain(import.meta.url)) {
  const [origin, from, ...more] = process.argv.slice(2);
  try {
    if (more.length) throw new Error('Say the address, and at most one folder.');
    const files = await build({ origin: pageOrigin(origin), ...from ? { from: path.resolve(from) } : {} });
    console.log(`dist is ready for ${origin}:\n${files.map(name => `  ${name}`).join('\n')}`);
  } catch (error) { console.error(/** @type {Error} */ (error).message); process.exitCode = 1; }
}
