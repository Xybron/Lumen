import { computed, ref, shallowRef, watch } from 'vue';
import { startWs, subscribeWs, useConnection } from './ws';
import type { TimerCommand, TimerSnapshot, TimerState } from '../../../shared/timers';

const snapshot = shallowRef<TimerState | null>(null);
const updated = ref(0), error = ref('');
let receivedAt = 0, started = false, pending: Promise<void> | null = null;
function accept(value: TimerState) {
  const old = snapshot.value;
  if (old?.epoch === value.epoch && (old.revision > value.revision || old.revision === value.revision && old.serverNow > value.serverNow)) return;
  snapshot.value = value; receivedAt = performance.now(); error.value = ''; updated.value++;
}
const UNREACHABLE = 'The local timer service could not be reached.';
async function request<T>(path = '', body?: unknown): Promise<T> {
  const response = await fetch(`/api/timers${path}`, { credentials: 'include', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) }).catch(() => { throw new Error(UNREACHABLE); });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw new Error(value?.error || UNREACHABLE);
  return value;
}
export function refreshTimers(): Promise<void> {
  if (pending) return pending;
  pending = request<TimerState>().then(accept).catch(cause => { error.value = cause.message; }).finally(() => { pending = null; });
  return pending;
}
export function startTimerClient() {
  if (started) return; started = true; startWs();
  subscribeWs(message => { if (message.t === 'timer-state') accept(message.payload); if (message.t === 'content-updated' || message.t === 'data-cleared') void refreshTimers(); });
  watch(useConnection(), value => { if (value === 'online') void refreshTimers(); });
  // One shared UI heartbeat; clocks never send browser ticks to the station.
  setInterval(() => { updated.value++; }, 200);
  // Re-anchor after sleep and periodically while an output stays open. Browser
  // monotonic clocks can pause during macOS sleep or miss a system-clock change.
  setInterval(() => { void refreshTimers(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshTimers(); });
  window.addEventListener('pageshow', () => { void refreshTimers(); });
  void refreshTimers();
}
export function timerNow() { return snapshot.value ? snapshot.value.serverNow + Math.max(0, performance.now() - receivedAt) : Date.now(); }
export function timerSnapshot(channelId: string): TimerSnapshot | undefined { return snapshot.value?.timers.find(timer => timer.channelId === channelId); }
export function useTimers() {
  startTimerClient();
  return { snapshot, error, now: computed(() => { updated.value; return timerNow(); }), refresh: refreshTimers,
    async command(id: string, command: TimerCommand) { accept(await request<TimerState>(`/${encodeURIComponent(id)}/command`, command)); },
    async present(id: string) { const result = await request<{ state: TimerState; sceneId: string }>(`/${encodeURIComponent(id)}/present`, {}); accept(result.state); return result.sceneId; },
  };
}
