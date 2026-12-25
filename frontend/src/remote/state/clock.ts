import { onScopeDispose, ref } from 'vue';

/** Date.now(), again every second, for the few places that count down. */
export function useClock() {
  const now = ref(Date.now()), timer = setInterval(() => { now.value = Date.now(); }, 1000);
  onScopeDispose(() => clearInterval(timer));
  return now;
}
