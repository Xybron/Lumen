import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';

// What this computer's own address answers to a phone's browser: the same page as the public address, and nothing
// else of Lumen. Everyone in the building can reach it, so it has its own checks and never shows an error's details.

const FILE = /^\/(?:assets\/)?[\w.-]+\.(?:js|css|woff2|png|svg|ico|webp)$/;
const TICKET_NAME = /^[A-Za-z0-9_-]{12}$/, TICKET = /^[A-Za-z0-9_-]{0,400}$/, YEAR_AND_MORE = 34_560_000;

/** Whether this is a request for one of our own addresses, from our own page: 0, or the status that refuses it.
 * Another website can point its name here, link here, or try to post here. */
export function refusal({ headers, method }: IncomingMessage, origins: readonly string[]): number {
  const own = origins.find(origin => new URL(origin).host === headers.host);
  if (!own) return 421;
  // Browsers always say where a socket or a post comes from, and no page can change that. It is all that counts then:
  // for a socket not every browser finds that https and wss belong together, and calls it cross-site.
  if (headers.origin !== undefined) return headers.origin === own ? 0 : 403;
  if (headers.upgrade || method !== 'GET' && method !== 'HEAD') return 403;
  // Opening a link from another page is fine. Using ours inside it is not.
  const site = headers['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none' || headers['sec-fetch-mode'] === 'navigate' ? 0 : 403;
}
/** One sentence for a person, without the phone page. */
function say(res: Response, status: number, words: string) {
  res.status(status).set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'").type('html')
    .send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Lumen</title><p style="font:18px/1.5 system-ui,sans-serif;max-width:22em;margin:30vh auto;padding:0 24px;text-align:center">${words}</p></html>`);
}

/** `pages` is the folder of the phone page. */
export function createLocalPage({ pages, origins }: { pages: string; origins(): readonly string[] }) {
  const app = express(); app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), microphone=(), display-capture=(), geolocation=()' });
    const status = refusal(req, origins());
    if (status) { res.status(status).end(); return; }
    // Host is one of ours. It is written out for browsers that don't count a socket as 'self'.
    res.set('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self' wss://${req.headers.host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    next();
  });
  app.get('/', (_req, res, next) => {
    fs.readFile(path.join(pages, 'index.html'), 'utf8').then(
      // The page has to know where it is before anything answers. An update must reach it the next time it is opened.
      page => res.set('Cache-Control', 'no-cache').type('html').send(page.replace(/<html\b/i, '<html data-path="local"')),
      () => say(res, 503, 'The phone page is missing. Update Lumen on the computer.'),
    ).catch(next);
  });
  // The remote control before shared links. Phones still have it on their Home Screen.
  app.get('/remote', (_req, res) => say(res, 200, 'Remote control has changed. Ask for the new link at the computer.'));
  app.get(FILE, (req, res, next) => {
    // The names in assets change with their content.
    res.set('Cache-Control', req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.sendFile(req.path.slice(1), { root: pages }, error => {
      if (!error) return;
      // Half a file helps nobody, and the page would wait for the rest.
      if (res.headersSent) res.destroy(); else { res.set('Cache-Control', 'no-store'); next(); }
    });
  });
  // Keeps what the page sealed for itself in a cookie, because phones forget what a page stores. No client compresses it.
  app.post('/v1/ticket', (req, res, next) => { if (req.is('application/json')) next(); else res.status(415).end(); }, express.json({ limit: '8kb', inflate: false }), (req, res) => {
    const { name, ticket } = req.body ?? {};
    if (typeof name !== 'string' || !TICKET_NAME.test(name) || typeof ticket !== 'string' || !TICKET.test(ticket)) { res.status(400).end(); return; }
    // Readable by the page, which has to open it.
    res.set('Set-Cookie', `__Host-lumen-${name}=${ticket}; Path=/; Max-Age=${ticket ? YEAR_AND_MORE : 0}; Secure; SameSite=Strict`).status(204).end();
  });
  app.use((_req, res) => say(res, 404, 'Nothing is here. Open the link you were sent again.'));
  app.use(({ status }: { status?: number }, _req: Request, res: Response, next: NextFunction) => { if (res.headersSent) next(); else res.status(status! >= 400 && status! < 500 ? status! : 500).end(); });
  return app;
}
