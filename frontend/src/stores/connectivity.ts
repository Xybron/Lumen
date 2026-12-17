import { computed, onScopeDispose, ref } from 'vue';
import { defineStore } from 'pinia';

type ConnectionState = 'checking' | 'online' | 'offline';
interface StationConnectivity { state: 'unknown' | 'online' | 'offline'; checkedAt: string | null; checking: boolean }

/** Internet availability and access to the station are independent. In particular,
 * navigator.onLine=false must never disable localhost or LAN authoring. */
export const useConnectivityStore = defineStore('connectivity', () => {
  const internetStatus = ref<ConnectionState>('checking');
  const stationStatus = ref<ConnectionState>('checking');
  const checkedAt = ref<string | null>(null);
  const checking = ref(false);
  const browserOnline = ref(navigator.onLine);
  const internetAvailable = computed(() => internetStatus.value === 'online');
  const internetUnavailable = computed(() => internetStatus.value === 'offline');
  const clientInternetUnavailable = computed(() => !browserOnline.value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  let controller: AbortController | undefined;
  let running = false;
  let generation = 0;

  function schedule(delay: number) {
    clearTimeout(timer);
    if (running) timer = setTimeout(() => { void poll(); }, delay);
  }
  function poll(force = false): Promise<void> {
    if (pending) return pending;
    checking.value = true;
    const request = new AbortController(), token = generation;
    controller = request;
    const timeout = setTimeout(() => request.abort(), 7000);
    let next = 15000;
    pending = (async () => {
      try {
        let response: Response;
        try {
          response = await fetch(force ? '/api/connectivity/check' : '/api/connectivity', {
            method: force ? 'POST' : 'GET', credentials: 'include', cache: 'no-store', signal: request.signal,
          });
        } catch (error) {
          // Forced checks follow network changes, which can cut off even a request
          // to this computer. Confirm with a plain status read before reporting
          // the station unreachable.
          if (!force || request.signal.aborted) throw error;
          response = await fetch('/api/connectivity', { credentials: 'include', cache: 'no-store', signal: request.signal });
        }
        // Public contribution/mobile pages use a separate pairing session.
        // An expired operator login is not a station outage either.
        if (response.status === 401 || response.status === 403) response = await fetch('/api/connectivity', {
          credentials: 'include', cache: 'no-store', signal: request.signal,
        });
        if (!response.ok) throw new Error(`Connectivity check failed (${response.status})`);
        const value = await response.json() as StationConnectivity;
        if (token !== generation) return;
        if (!['unknown', 'online', 'offline'].includes(value.state)) throw new Error('Invalid connectivity status');
        stationStatus.value = 'online';
        internetStatus.value = value.state === 'unknown' ? 'checking' : value.state;
        checkedAt.value = value.checkedAt;
        if (value.checking || value.state === 'unknown') next = 1500;
      } catch {
        if (token !== generation) return;
        stationStatus.value = 'offline';
        // Do not confuse an unreachable station with proof that the internet is down.
        internetStatus.value = 'checking';
        next = 5000;
      } finally {
        clearTimeout(timeout);
        if (token === generation) {
          checking.value = false; pending = undefined; controller = undefined; schedule(next);
        }
      }
    })();
    return pending;
  }
  function networkChanged() { browserOnline.value = navigator.onLine; void poll(true); }
  function visible() { if (!document.hidden) void poll(); }
  function start() {
    if (running) return;
    running = true;
    window.addEventListener('online', networkChanged);
    window.addEventListener('offline', networkChanged);
    document.addEventListener('visibilitychange', visible);
    void poll();
  }
  function stop() {
    running = false; generation++; clearTimeout(timer); controller?.abort();
    controller = undefined; pending = undefined; checking.value = false;
    window.removeEventListener('online', networkChanged);
    window.removeEventListener('offline', networkChanged);
    document.removeEventListener('visibilitychange', visible);
  }
  onScopeDispose(stop);
  return { internetStatus, stationStatus, checkedAt, checking, browserOnline, internetAvailable,
    internetUnavailable, clientInternetUnavailable, start, stop, refresh: () => poll(true) };
});
