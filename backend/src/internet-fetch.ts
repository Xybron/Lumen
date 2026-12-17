import { lookup as systemLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Raised when an internet hostname did not resolve before the caller's
 * deadline. Callers already treat it like any other failed internet request. */
export class InternetUnavailableError extends TypeError {
  constructor(readonly hostname: string, options?: ErrorOptions) {
    super(`Could not reach ${hostname}. The internet may be unavailable.`, options);
    this.name = 'InternetUnavailableError';
  }
}

type Lookup = (hostname: string) => Promise<unknown>;

/** A fetch for internet services that can never stall the local station.
 *
 * Hostname lookups use the operating system resolver (getaddrinfo), which runs
 * on Node's small worker pool and cannot be cancelled. On a network whose
 * internet is down, a lookup can hang for tens of seconds, and the same workers
 * serve every file read and write. Repeated internet checks used to queue
 * lookups faster than they timed out, until the station stopped answering
 * ("Station disconnected", "Failed to fetch") and only a restart helped.
 *
 * So at most one lookup per hostname is ever outstanding. Callers wait for it
 * only until their own abort signal fires, and share it rather than adding
 * another. Lookups still use the system resolver, so VPNs, hosts files and
 * encrypted DNS behave exactly as before. */
export function createInternetFetch(options: { lookup?: Lookup; fetch?: typeof fetch } = {}) {
  const resolve = options.lookup ?? (hostname => systemLookup(hostname, { all: true }));
  const pending = new Map<string, Promise<unknown>>();

  function resolveHost(hostname: string, signal?: AbortSignal | null): Promise<void> {
    if (!hostname || hostname === 'localhost' || isIP(hostname.replace(/^\[|\]$/g, ''))) return Promise.resolve();
    let lookup = pending.get(hostname);
    if (!lookup) {
      const started: Promise<unknown> = new Promise(settle => settle(resolve(hostname))).finally(() => {
        if (pending.get(hostname) === started) pending.delete(hostname);
      });
      started.catch(() => {}); // Every caller observes the outcome; none is unhandled.
      pending.set(hostname, started);
      lookup = started;
    }
    return new Promise<void>((done, fail) => {
      if (signal?.aborted) { fail(new InternetUnavailableError(hostname, { cause: signal.reason })); return; }
      const abort = () => fail(new InternetUnavailableError(hostname, { cause: signal?.reason }));
      signal?.addEventListener('abort', abort, { once: true });
      lookup.then(() => done(), error => fail(new InternetUnavailableError(hostname, { cause: error })))
        .finally(() => signal?.removeEventListener('abort', abort));
    });
  }

  async function internetFetch(input: Parameters<typeof fetch>[0], init: RequestInit = {}): Promise<Response> {
    const request = input instanceof Request ? input : undefined;
    await resolveHost(new URL(request ? request.url : String(input)).hostname, init.signal ?? request?.signal);
    return (options.fetch ?? fetch)(input, init);
  }
  return Object.assign(internetFetch, { resolveHost, outstanding: () => pending.size });
}

export const internetFetch = createInternetFetch();
