import type { RemoteIce } from './types.js';

// The addresses and passwords for direct connections. The relay makes a TURN password for each page
// on a phone, so that one can be taken back without the others.

/** A TURN password can't be renewed while it is in use. One with less time left than a service takes is
 * asked for again, and then the relay gives a new one. */
const LEAST = 2 * 3_600_000;

/** Only what a browser accepts: with one wrong entry it makes no connection at all. */
function servers(kind: 'stun' | 'turn', list: unknown): RTCIceServer[] {
  return (Array.isArray(list) ? list : []).slice(0, 4).flatMap(entry => {
    const urls = [entry?.urls].flat().filter(url => typeof url === 'string' && url.length < 200 && RegExp(`^${kind}s?:\\S+$`).test(url));
    if (!urls.length) return [];
    if (kind === 'stun') return [{ urls }];
    return typeof entry.username === 'string' && typeof entry.credential === 'string' ? [{ urls, username: entry.username, credential: entry.credential }] : [];
  });
}

interface Lists { ice: Promise<RemoteIce>; until: number; settle(ice: RemoteIce): void }

interface RelayIceOptions {
  say(message: object): void;
  /** For an answer, in ms. */
  wait: number;
  /** How long a connection can be dead before anyone knows, in ms. */
  unsure: number;
}
export function createRelayIce({ say, wait, unsure }: RelayIceOptions) {
  /** Who left, and when the relay was told. What goes into a dead connection is lost, so the next one says it again. */
  const lists = new Map<string, Lists>(), ended = new Map<string, number>();
  let stun: RTCIceServer[] = [], relayTime: (() => number) | null = null;
  function end(who: string) { ended.set(who, relayTime ? performance.now() : Infinity); if (relayTime) say({ t: 'ice-end', for: who }); }
  return {
    /** The relay is there. It may have taken back what it gave out before, so everything is asked for again. */
    on(said: { stun?: unknown }, time: () => number) {
      stun = servers('stun', said.stun); relayTime = time;
      for (const known of lists.values()) known.until = 0;
      for (const who of ended.keys()) end(who);
    },
    /** The connection is gone, perhaps since a while. What was said in that time is for the next one, whenever it comes. */
    off() {
      if (!relayTime) return;
      relayTime = null;
      for (const [who, told] of ended) if (performance.now() - told > unsure) ended.delete(who); else ended.set(who, Infinity);
    },
    ask(who: string): Promise<RemoteIce> {
      const known = lists.get(who), now = performance.now();
      if (known && now < known.until) return known.ice;
      if (!relayTime) return Promise.resolve({ stun: [], turn: [] });
      let settle!: Lists['settle'];
      const ice = new Promise<RemoteIce>(resolve => { settle = resolve; });
      lists.set(who, { ice, until: now + wait, settle });
      // Without TURN most connections work as well. An answer that comes later is there for the next attempt.
      setTimeout(() => settle({ stun, turn: [] }), wait).unref();
      say({ t: 'ice', for: who });
      return ice;
    },
    answered(said: { for?: unknown; stun?: unknown; turn?: unknown; until?: unknown }) {
      const asked = lists.get(said.for as string);
      if (!asked || !relayTime) return;
      const turn = servers('turn', said.turn), found = servers('stun', said.stun), ice = { stun: found.length ? found : stun, turn };
      const left = Number(said.until) - relayTime() - (turn.length ? LEAST : 0);
      asked.ice = Promise.resolve(ice); asked.until = performance.now() + left; asked.settle(ice);
    },
    forget(who: string) { if (lists.delete(who)) end(who); },
  };
}
