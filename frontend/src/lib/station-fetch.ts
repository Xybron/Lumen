/** Shown instead of the browser's bare "Failed to fetch" when a request to this
 * window's own Lumen station never gets an answer. */
export const STATION_UNREACHABLE = 'Lumen could not reach this station. Try again in a moment. If it keeps happening, quit and reopen Lumen.';

// Chromium/Electron, Safari and Firefox wording for a request that got no response.
const NETWORK_FAILURE = /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource)/;

export class StationUnreachableError extends TypeError {
  constructor(options?: ErrorOptions) {
    super(STATION_UNREACHABLE, options);
    this.name = 'StationUnreachableError';
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** Network failures of same-origin requests (the station) get an operator-readable
 * message. Aborts, invalid requests and other origins are passed through unchanged.
 * The error is still a TypeError, so existing "could not reach" checks keep working.
 *
 * A change of Wi-Fi or cable can cut off even a request to this computer, so a
 * read that fails that way is repeated once. Actions are never sent twice. */
export function withStationErrors(nativeFetch: typeof fetch, origin: string, retryDelayMs = 400): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    let station = false;
    try { station = new URL(request ? request.url : String(input), origin).origin === origin; } catch { /* fetch reports it */ }
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const signal = init?.signal ?? request?.signal;
    for (let attempt = 1; ; attempt++) {
      try { return await nativeFetch(input, init); }
      catch (error) {
        if (!station || !(error instanceof TypeError) || error instanceof StationUnreachableError || !NETWORK_FAILURE.test(error.message)) throw error;
        if (attempt === 1 && SAFE_METHODS.has(method) && !signal?.aborted) {
          await new Promise(resolve => setTimeout(resolve, retryDelayMs));
          continue;
        }
        throw new StationUnreachableError({ cause: error });
      }
    }
  };
}

export function installStationFetchErrors(target: Window & typeof globalThis = window) {
  target.fetch = withStationErrors(target.fetch.bind(target), target.location.origin);
}
