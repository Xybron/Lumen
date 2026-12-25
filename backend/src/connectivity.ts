import { Router, type RequestHandler } from 'express';
import { requireSession } from './auth.js';
import type { BroadcastSnapshot } from '../../shared/broadcast.js';
import { ProductionError } from './production-store.js';
import { internetFetch } from './internet-fetch.js';

export type InternetState = 'unknown' | 'online' | 'offline';
export interface ConnectivitySnapshot {
  state: InternetState;
  checkedAt: string | null;
  checking: boolean;
}

// HTTPS and an exact empty-response status reject captive portals. Two separate
// networks avoid interpreting one provider's outage as a station outage. No
// station identity, credentials, user content or cookies leave the machine.
const CHECK_URLS = ['https://www.gstatic.com/generate_204', 'https://cp.cloudflare.com/generate_204'];
const CHECK_INTERVAL_MS = 20_000;
const MIN_CHECK_INTERVAL_MS = 5_000;

export class ConnectivityMonitor {
  private state: InternetState = 'unknown';
  private checkedAt: number | null = null;
  private pending: Promise<ConnectivitySnapshot> | null = null;
  private timer?: NodeJS.Timeout;
  private controller?: AbortController;
  private closed = false;
  private listeners = new Set<(state: InternetState) => void>();
  constructor(private options: { fetch?: typeof fetch; now?: () => number; timeoutMs?: number } = {}) {}
  private now() { return (this.options.now ?? Date.now)(); }
  snapshot(): ConnectivitySnapshot {
    return { state: this.state, checkedAt: this.checkedAt === null ? null : new Date(this.checkedAt).toISOString(), checking: !!this.pending };
  }
  /** Hears when the internet goes or comes back. Returns how to stop. */
  subscribe(listener: (state: InternetState) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private set(state: InternetState) {
    const changed = state !== this.state; this.state = state; this.checkedAt = this.now();
    if (changed) for (const listener of this.listeners) try { listener(state); } catch (error) { console.error('[connectivity] A listener failed:', error); }
  }
  start() {
    if (this.timer || this.closed) return;
    void this.check();
    this.timer = setInterval(() => { void this.check(); }, CHECK_INTERVAL_MS);
    this.timer.unref();
  }
  check(): Promise<ConnectivitySnapshot> {
    if (this.pending) return this.pending;
    if (this.closed || (this.checkedAt !== null && this.now() - this.checkedAt < MIN_CHECK_INTERVAL_MS)) return Promise.resolve(this.snapshot());
    const controller = this.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 4_000);
    const fetcher = this.options.fetch ?? internetFetch;
    const work = (async () => {
      let online = false;
      try {
        await Promise.any(CHECK_URLS.map(async url => {
          const response = await fetcher(url, { method: 'HEAD', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal });
          await response.body?.cancel();
          if (response.status !== 204) throw new Error('Internet check did not return its expected response.');
        }));
        online = true;
      } catch { /* No reachable check endpoint. Preserve all local services. */ }
      finally { clearTimeout(timeout); controller.abort(); }
      if (!this.closed) this.set(online ? 'online' : 'offline');
    })();
    this.pending = work.then(() => { this.pending = null; return this.snapshot(); });
    return this.pending;
  }
  close() { this.closed = true; clearInterval(this.timer); this.controller?.abort(); this.listeners.clear(); }
  async assertInternet() {
    if (this.state === 'offline' && (await this.check()).state === 'offline') {
      throw new ProductionError(503, 'This feature needs an internet connection. Your local library, editing and presentation remain available offline.');
    }
  }
}

export function broadcastRequiresInternet(snapshot: BroadcastSnapshot, destination?: string): boolean {
  if (destination) return destination !== 'watch' || snapshot.mode !== 'local-watch';
  return snapshot.config.destinations.some(item => item.enabled)
    || (snapshot.config.watch.enabled && snapshot.mode !== 'local-watch');
}

/** Only remote authoring and new cloud recognition sessions require Internet.
 * Local model selection, Bible imports, local RTMP and LAN outputs do not. */
export function requiresInternet(method: string, pathname: string, body?: unknown): boolean {
  if (method === 'GET' && /^\/worship\/(?:online-songs(?:\/[^/]+)?|web-songs)\/?$/.test(pathname)) return true;
  if (method === 'POST' && /^\/notes\/channels\/[^/]+\/items\/[^/]+\/recap\/generate$/.test(pathname)) return true;
  if (method === 'POST' && /^\/worship\/(?:cleanup|song-link)\/?$/.test(pathname)) return true;
  return method === 'POST' && /^\/(?:worship\/channels\/[^/]+|notes\/channels\/[^/]+\/items\/[^/]+)\/listening\/?$/.test(pathname)
    && !!body && typeof body === 'object' && 'provider' in body && body.provider === 'assemblyai';
}

export function createConnectivityRouter(monitor: ConnectivityMonitor) {
  const router = Router();
  router.get('/connectivity', (_req, res) => { res.set('Cache-Control', 'no-store').json(monitor.snapshot()); });
  router.post('/connectivity/check', requireSession, async (_req, res, next) => {
    try { res.set('Cache-Control', 'no-store').json(await monitor.check()); } catch (error) { next(error); }
  });
  const guard: RequestHandler = (req, res, next) => {
    if (!requiresInternet(req.method, req.path, req.body) || monitor.snapshot().state !== 'offline') { next(); return; }
    // Authenticate before returning an operation error. Recheck is deduplicated
    // and throttled so a stale offline observation cannot trap a recovered user.
    requireSession(req, res, () => {
      void monitor.check().then(status => {
        if (status.state !== 'offline') { next(); return; }
        res.set('Retry-After', '5').status(503).json({ code: 'INTERNET_OFFLINE', error: 'This feature needs an internet connection. Your local library, editing and presentation remain available offline.' });
      }).catch(next);
    });
  };
  router.use(guard);
  return router;
}
