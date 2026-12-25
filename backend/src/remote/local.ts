import type { RemoteLocalIssue } from '../../../shared/remote-control.js';
import { ProductionError } from '../production-store.js';
import type { stationRemoteAccess } from '../station-remote.js';
import { guard } from './guard.js';
import type { RemoteGateway } from './local-gateway.js';
import { createLocalServer, type LocalListener, type LocalSecret, type LocalServerOptions } from './local-server.js';
import type { RemoteLocalAccess } from './types.js';

// This computer's own address, for phones in the building when there is no internet. It follows the computer's
// networks (Wi-Fi, cable, its own hotspot) and listens on each of them by itself, never on a VPN.

export interface RemoteLocalOptions extends Omit<LocalServerOptions, 'origins'> {
  /** What an operator sets up in Lumen, stationRemoteAccess(DATA_DIR), or an administrator's own address,
   * remoteGatewayFromEnv(), which is always on. */
  source: ReturnType<typeof stationRemoteAccess> | RemoteGateway;
  times?: typeof LOCAL_TIMES;
}
export const LOCAL_TIMES = {
  /** How often to look at the networks, and how long one may be gone before its phones are let go. */
  look: 15_000, away: 60_000,
  /** A look reads and checks certificates, and every open window asks after every change. So what was seen just now counts. */
  fresh: 2000,
};
interface Place { host: string; origin: string; address: string; hotspot: boolean }

/** What an operator can put right with one press. */
const FIXABLE = new Set<RemoteLocalIssue | null>(['not-set-up', 'address-changed', 'expired', 'replaced', 'damaged']);
/** Windows refuses ports that it keeps for itself (Hyper-V, WSL) with EACCES. Node names what is wrong with a key or a certificate. */
export const listenIssue = (code = ''): RemoteLocalIssue => code === 'EACCES' || code === 'EPERM' ? 'port-reserved' : code === 'EADDRNOTAVAIL' ? 'no-network' : /^ERR_(?:OSSL|TLS|CRYPTO)/.test(code) ? 'damaged' : 'port-busy';

export function createRemoteLocal({ source, times = LOCAL_TIMES, ...options }: RemoteLocalOptions): RemoteLocalAccess {
  /** Where phones can find this computer now. */
  let places: Place[] = [];
  /** Where it listens, with the last look that found the network. */
  const live = new Map<string, LocalListener & { host: string; origin: string; seen: number }>(), always = 'origin' in source;
  const listen = createLocalServer({ ...options, origins: () => [...live.values()].map(({ origin }) => origin) });
  let wanted = always, closed = false, looked = -Infinity, port = 0, secret: LocalSecret | undefined;
  let issue: RemoteLocalIssue | null = null, fingerprint: string | null = null;
  const listeners = new Set<() => void>(), addresses = () => places.filter(({ host }) => live.has(host)).map(({ address, hotspot, origin }) => ({ address, hotspot, origin }));

  async function stop(which: (listener: { seen: number }) => boolean) {
    const over = [...live.values()].filter(which);
    for (const { host } of over) live.delete(host);
    await Promise.all(over.map(listener => listener.close()));
  }
  async function serve(next: LocalSecret & { port: number }) {
    if (next.port !== port) await stop(() => true);
    else if (!next.key.equals(secret!.key) || !next.cert.equals(secret!.cert)) for (const listener of live.values()) listener.renew(next);
    ({ port } = next); secret = { key: next.key, cert: next.cert };
    const problems: RemoteLocalIssue[] = [];
    for (const { host, origin } of places) {
      const there = live.get(host);
      if (there) { there.seen = looked; continue; }
      if (closed) return;
      try { live.set(host, { ...await listen(host, port, secret), host, origin, seen: looked }); }
      catch (error) { problems.push(listenIssue((error as NodeJS.ErrnoException).code)); }
    }
    // One of them is enough. A hotspot that was just turned off never hides a port that is taken.
    issue = problems.length < places.length ? null : problems.find(problem => problem !== 'no-network') ?? problems[0] ?? null;
  }
  async function look(setUp: boolean) {
    if ('origin' in source) {
      places = [{ host: source.host, origin: source.origin, address: new URL(source.origin).hostname, hotspot: false }];
      await serve(source);
    } else {
      const found = await (setUp ? source.setup() : source.load());
      if (found.status === 'off') { places = []; fingerprint = null; issue = found.reason; }
      else {
        places = wanted ? found.networks.map(({ address, hotspot }) => ({ host: address, address, hotspot, origin: new URL(`https://${address}:${found.port}`).origin })) : [];
        ({ fingerprint } = found);
        await serve(found);
      }
    }
    // Wi-Fi often drops for a few seconds. When it is back, the phones are still there.
    await stop(({ seen }) => !wanted || looked - seen > times.away);
  }
  /** One after the other, or two of them would want the same port. */
  let turn: Promise<unknown> = Promise.resolve(), told: RemoteLocalIssue | null = null, known = '';
  function update(setUp = false) {
    looked = performance.now();
    const mine = turn.then(() => look(setUp)).then(() => {
      if (issue !== told && issue && issue !== 'not-set-up') console.warn(`[remote] Phones can’t use this computer’s own address: ${issue}.`);
      told = issue;
      const now = JSON.stringify([issue, fingerprint, addresses()]);
      if (now !== known) { known = now; for (const listener of listeners) listener(); }
    });
    turn = mine.catch(() => {});
    return mine;
  }
  const follow = guard('this computer’s own address', () => update());
  const timer = setInterval(() => { if (wanted) follow(); }, times.look); timer.unref();
  if (always) follow();

  return {
    async view() {
      await (performance.now() - looked < times.fresh ? turn : update()).catch(() => {});
      const there = addresses();
      return { on: there.length > 0, issue, canSetUp: !always && FIXABLE.has(issue), fingerprint, addresses: there };
    },
    async setUp() {
      if (always) throw new ProductionError(409, 'This computer’s own address for phones is set up by its administrator.');
      try { await update(true); }
      catch (error) {
        if (error instanceof ProductionError) throw error;
        console.warn('[remote] This computer’s own address for phones could not be set up.');
        throw new ProductionError(503, 'Lumen couldn’t set up this computer’s own address. Check that Lumen’s data folder can be saved to, then try again.');
      }
    },
    certificate: async () => 'origin' in source ? null : source.certificate(),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    want(on) { if (always || on === wanted) return; wanted = on; follow(); },
    async close() { closed = true; clearInterval(timer); await turn; await stop(() => true); },
  };
}
