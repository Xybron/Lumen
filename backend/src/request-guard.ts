// Keeps other websites away from the station. The station answers on this
// computer without asking who is calling for many reads, so a page open in any
// browser here must not be able to reach it: not by posting to 127.0.0.1, not by
// opening a WebSocket (browsers do not apply CORS to those), and not by pointing
// its own domain at 127.0.0.1 (DNS rebinding). Programs that are not browsers
// send no Origin and are unaffected.
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

export interface RequestGuardOptions {
  /** The address the station listens on. */
  host: string;
  /** Exact extra page origins, such as the development server. */
  origins?: string[];
  /** Extra host names an administrator serves the station under. */
  hosts?: string[];
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const isLoopbackName = (name: string) => name === 'localhost' || name.endsWith('.localhost') || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name);

/** The host name in a Host header, or null when it is missing or malformed. */
export function hostName(header: string | undefined): string | null {
  if (!header || !/^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d{1,5})?$/i.test(header)) return null;
  const name = header.startsWith('[') ? header.slice(1, header.indexOf(']')) : header.replace(/:\d+$/, '');
  return name.toLowerCase().replace(/\.$/, '');
}

export function configuredHosts(value = process.env.LUMEN_ALLOWED_HOSTS): string[] {
  return (value ?? '').split(',').map(name => name.trim().toLowerCase()).filter(name => {
    const valid = /^[a-z0-9.-]{1,253}$/.test(name);
    if (name && !valid) console.warn(`[lumen] LUMEN_ALLOWED_HOSTS: "${name}" was ignored. Use a plain name such as lumen.example.com, without https:// or a port.`);
    return valid;
  });
}

const loopbackAddress = (address: string | undefined) => !address || address === '::1' || /^(::ffff:)?127\./.test(address);
/** Where a socket comes from: a network address, or null for this computer.
 * Behind a proxy here, that is the address the proxy reports. Only a listed
 * public name means there is one. */
export function visitorAddress(req: Pick<IncomingMessage, 'headers' | 'socket'>, proxied = !!process.env.LUMEN_ALLOWED_HOSTS): string | null {
  const address = req.socket?.remoteAddress;
  if (!loopbackAddress(address)) return address!;
  const forwarded = proxied && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim();
  return forwarded && !loopbackAddress(forwarded) ? forwarded : null;
}

export function createRequestGuard(options: RequestGuardOptions) {
  const bound = options.host.toLowerCase().replace(/^\[|\]$/g, ''), local = isLoopbackName(bound);
  const named = new Set(options.hosts ?? []), hosts = new Set([bound, ...named]), origins = new Set((options.origins ?? []).map(value => new URL(value).origin));
  const hostAllowed = (header: string | undefined) => {
    const name = hostName(header);
    if (!name) return false;
    // DNS rebinding needs a name. An administrator who opens the station to a
    // network reaches it by address, or lists its name in LUMEN_ALLOWED_HOSTS.
    return isLoopbackName(name) || hosts.has(name) || !local && isIP(name) !== 0;
  };
  const originAllowed = (origin: string, host: string | undefined) => {
    if (origins.has(origin)) return true;
    // A proxy may pass its own address on as Host, so a listed public name is
    // trusted as an Origin too.
    try { const url = new URL(origin); return ['http:', 'https:'].includes(url.protocol) && (named.has(url.hostname) || !!host && url.host === new URL(`${url.protocol}//${host}`).host); }
    catch { return false; }
  };

  /** Why a request must be refused, or null when it may continue. */
  function refusal(req: Pick<IncomingMessage, 'headers' | 'method'>, upgrade = false): { status: number; error: string } | null {
    const { host, origin } = req.headers, site = req.headers['sec-fetch-site'], mode = req.headers['sec-fetch-mode'];
    if (!hostAllowed(host)) return { status: 421, error: 'This station does not recognise this address. Open it by its IP address, or add this name to LUMEN_ALLOWED_HOSTS.' };
    if (origin !== undefined && !originAllowed(origin, host)) return { status: 403, error: 'This page is not allowed to use the station.' };
    if (site === 'cross-site' || site === 'same-site' && origin === undefined) {
      // Following a link into Lumen is fine; loading its data into another page is not.
      const navigation = !upgrade && mode === 'navigate' && SAFE_METHODS.has(req.method ?? 'GET');
      if (!navigation && origin === undefined) return { status: 403, error: 'This page is not allowed to use the station.' };
    }
    return null;
  }

  function middleware(req: Request, res: Response, next: NextFunction) {
    const refused = refusal(req);
    if (refused) return res.status(refused.status).json({ error: refused.error });
    // Lumen is never shown inside another site, and nothing it serves should be
    // guessed into a different type or read by another site's page.
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
    });
    next();
  }
  return { middleware, refusal };
}
