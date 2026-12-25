import { randomBytes } from 'node:crypto';
import type { RemoteIssue } from '../../../shared/remote-control.js';
import { InternetUnavailableError, internetFetch } from '../internet-fetch.js';
import type { StationRemoteCloud } from './cloud.js';
import { guard } from './guard.js';
import { createRelayIce } from './relay-ice.js';
import { openRelaySocket, SOCKET_TIMES, type RelayEnd, type RelaySocket } from './relay-socket.js';
import type { RemoteRelay, RemoteWiring } from './types.js';

// Keeps one connection to the public relay for as long as it is wanted, and says what is wrong when there is none.
// Nothing here can be in the way of a service: every step has a limit, and between two tries there is a pause.

export const RELAY_TIMES = {
  ...SOCKET_TIMES, lookup: 10_000, ice: 3000,
  /** Before the next try. The last one goes on, or `slow` while another computer has our place. */
  waits: [1000, 2000, 5000, 10_000, 20_000], slow: 60_000,
  /** A connection that lasted this long was a good one, so the pauses begin again. */
  good: 10_000,
};
export interface RemoteRelayOptions extends RemoteWiring {
  /** REMOTE_ORIGIN. */
  origin: string;
  /** Lumen's version. */
  version: string;
  /** createRemoteCloud(). It also hears which pass the relay turned down. */
  cloud: Pick<StationRemoteCloud, 'pass'>;
  /** Whether anything else on the internet can be reached. Asked only when the relay can't be. */
  online?(): Promise<boolean>;
  // For tests.
  resolveHost?: typeof internetFetch.resolveHost; times?: typeof RELAY_TIMES;
  /** The time of day. */
  now?(): number;
  random?(): number;
}

interface Line { socket?: RelaySocket }

export function createRemoteRelay({ origin, version, key, accept, cloud, online = async () => false, resolveHost = internetFetch.resolveHost, times = RELAY_TIMES, now = Date.now, random = Math.random }: RemoteRelayOptions): RemoteRelay {
  const boot = randomBytes(16).toString('base64url'), { hostname } = new URL(origin), listeners = new Set<() => void>();
  let service: RemoteRelay['service'] = { state: 'idle', issue: null };
  let wanted = false, closed = false, tries = 0, refused: string | undefined;
  /** The one connection there is, from asking for a pass to its end. Whatever an older one still says changes nothing. */
  let line: Line | undefined;
  let pause: NodeJS.Timeout | undefined, leaving = Promise.resolve();
  const ice = createRelayIce({ say: message => line?.socket?.say(message), wait: times.ice, unsure: 2 * times.ping + times.silent });

  function set(state: RemoteRelay['service']['state'], issue: RemoteIssue | null = null) {
    if (state === service.state && issue === service.issue) return;
    service = { state, issue };
    for (const listener of [...listeners]) guard('news about the relay', listener)();
  }
  const connect = guard('connecting to the relay', async () => {
    pause = undefined;
    const mine: Line = line = {};
    try {
      const pass = await cloud.pass(key.route, refused);
      await resolveHost(hostname, AbortSignal.timeout(times.lookup));
      if (line !== mine) return;
      mine.socket = openRelaySocket({
        origin, version, boot, key, accept, cloud, pass, times, now,
        onready: (said, relayTime) => { ice.on(said, relayTime); console.log('[remote] Connected to the relay.'); set('on'); },
        onice: ice.answered, onend: end => ended(mine, end),
      });
    } catch (error) {
      const { issue, status } = (error ?? {}) as { issue?: RemoteIssue; status?: number };
      ended(mine, { issue: issue ?? (error instanceof InternetUnavailableError ? 'internet' : 'service'), why: issue ? `cloud ${status}` : 'no connection', lasted: 0 });
    }
  });
  /** A church's filter can hide just the relay. Whoever reads "no internet" then looks for the fault in the wrong place. */
  const ended = guard('the end of a connection', async (mine: Line, end: RelayEnd) => {
    const elsewhere = end.issue === 'internet' && !end.lasted && await online().catch(() => false);
    if (line === mine) lost(elsewhere ? { ...end, issue: 'service' } : end);
  });
  function lost({ issue, why, lasted, refused: pass = refused, least = 0 }: RelayEnd) {
    line = undefined; refused = pass; ice.off();
    if (lasted >= times.good) tries = 0;
    const wait = times.waits[tries++] ?? (issue === 'other-computer' ? times.slow : times.waits.at(-1)!);
    // The variation keeps all churches from coming back in the same moment after the relay was away.
    pause = setTimeout(connect, Math.max(least, wait * (.5 + random()))); pause.unref();
    if (service.state === 'on' || service.issue !== issue && !lasted) console.warn(`[remote] No connection to the relay: ${issue}, ${why}.`);
    // Most connections that end come back at the first try. Until that failed, nothing is wrong.
    if (lasted) set('connecting'); else set('offline', issue);
  }
  function stop() {
    clearTimeout(pause); pause = undefined;
    const socket = line?.socket;
    // Phones leave while it closes. The relay hears about their passwords from the next connection.
    line = undefined; ice.off();
    if (socket) leaving = socket.close();
  }
  return {
    get service() { return service; },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    want(on) {
      if (closed || on === wanted) return;
      wanted = on; tries = 0;
      if (on) { connect(); set('connecting'); } else { stop(); set('idle'); }
    },
    nudge() {
      if (!wanted) return;
      tries = 0;
      if (pause) { clearTimeout(pause); connect(); } else line?.socket?.check();
    },
    ice: ice.ask, forget: ice.forget,
    async close() { closed = true; wanted = false; listeners.clear(); stop(); set('idle'); await leaving; },
  };
}
