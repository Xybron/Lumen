export interface RendererHeartbeatTiming {
  longestTickGapMs: number;
  delayedTicks: number;
  lastDelayedTickAt: number | null;
  requestPending: boolean;
  requestStartedAt: number | null;
  longestRequestMs: number;
  failedRequests: number;
  timedOutRequests: number;
  cancelledRequests: number;
}

interface HeartbeatOptions {
  send(signal: AbortSignal): Promise<unknown>;
  onError?(error: unknown): void;
  signal?: AbortSignal;
  /** Monotonic time for elapsed measurements; injectable for deterministic tests. */
  now?: () => number;
}

const INTERVAL_MS = 250;
const REQUEST_TIMEOUT_MS = 3000;

/** One active, abortable heartbeat request. The deadline releases a stalled
 * request even when its response promise never settles. Any late settlement
 * belongs to that aborted request and cannot release a newer request's slot.
 * This reports liveness only; it never changes engine or capture state. */
export function createRendererHeartbeat(options: HeartbeatOptions) {
  const now = options.now ?? (() => performance.now());
  const timing: RendererHeartbeatTiming = {
    longestTickGapMs: 0, delayedTicks: 0, lastDelayedTickAt: null,
    requestPending: false, requestStartedAt: null, longestRequestMs: 0,
    failedRequests: 0, timedOutRequests: 0, cancelledRequests: 0,
  };
  type Request = { controller: AbortController; started: number; deadline?: ReturnType<typeof setTimeout> };
  let active: Request | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let previousTick = 0;
  let started = false, stopped = false;

  function finish(request: Request, failure?: { error: unknown; timedOut?: boolean }) {
    if (active !== request) return;
    clearTimeout(request.deadline);
    active = null;
    timing.requestPending = false;
    timing.longestRequestMs = Math.max(timing.longestRequestMs, Math.round(now() - request.started));
    if (failure) {
      timing.failedRequests++;
      if (failure.timedOut) timing.timedOutRequests++;
      options.onError?.(failure.error);
    }
  }

  function tick() {
    if (stopped) return;
    const time = now(), gap = time - previousTick;
    previousTick = time;
    timing.longestTickGapMs = Math.max(timing.longestTickGapMs, Math.round(gap));
    if (gap >= 1000) { timing.delayedTicks++; timing.lastDelayedTickAt = Date.now(); }
    beat();
  }

  function beat() {
    if (active || !started || stopped) return;
    const time = now();
    const request: Request = { controller: new AbortController(), started: time };
    active = request;
    timing.requestPending = true;
    timing.requestStartedAt = Date.now();
    request.deadline = setTimeout(() => {
      if (active !== request || stopped) return;
      const error = new DOMException('Renderer heartbeat request exceeded 3000 ms.', 'TimeoutError');
      // Abort the HTTP work before making the request slot available again.
      request.controller.abort(error);
      finish(request, { error, timedOut: true });
    }, REQUEST_TIMEOUT_MS);
    try {
      void options.send(request.controller.signal).then(
        () => finish(request),
        error => finish(request, { error }),
      );
    } catch (error) { finish(request, { error }); }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    options.signal?.removeEventListener('abort', stop);
    const request = active;
    if (request) {
      clearTimeout(request.deadline);
      active = null;
      timing.requestPending = false;
      timing.longestRequestMs = Math.max(timing.longestRequestMs, Math.round(now() - request.started));
      timing.cancelledRequests++;
      request.controller.abort(new DOMException('Renderer heartbeat stopped.', 'AbortError'));
    }
  }

  return {
    start() {
      if (started || stopped) return;
      if (options.signal?.aborted) { stop(); return; }
      started = true;
      previousTick = now();
      options.signal?.addEventListener('abort', stop, { once: true });
      timer = setInterval(tick, INTERVAL_MS);
    },
    stop,
    /** For news that can't wait for the next one. */
    beat,
    get timing(): Readonly<RendererHeartbeatTiming> { return { ...timing }; },
  };
}
