import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { AccessStatus, ProFeature } from '../../../shared/distribution.js';
export class AccessActionError extends Error {
  constructor(message: string, readonly recoveryVerified = false) { super(message); }
}
export const useAccessStore = defineStore('access', () => {
  const status = ref<AccessStatus | null>(null), error = ref('');
  const proPrompt = ref<ProFeature | null>(null);
  // A self-hosted station is always open; an activated one once its account is in.
  const admitted = computed(() => status.value?.managed === false || status.value?.admitted === true);
  const plan = computed(() => status.value?.managed === false ? 'pro' : status.value?.plan ?? 'free');
  function allows(feature: ProFeature) { return status.value?.managed === false || status.value?.features?.[feature] === true; }
  function requirePro(feature: ProFeature) { if (allows(feature)) return true; proPrompt.value = feature; return false; }
  let started = false, timer: ReturnType<typeof setTimeout> | undefined, generation = 0;
  async function load() {
    const request = ++generation;
    clearTimeout(timer);
    try {
      const response = await fetch('/api/access/status', { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Lumen could not check this station. Please try again.');
      const value = await response.json();
      if (request !== generation) return;
      status.value = value; error.value = '';
    } catch (e) { if (request === generation) error.value = (e as Error).message; }
    finally { if (started && request === generation) timer = setTimeout(() => void load(), status.value?.checking ? 500 : 15000); }
  }
  function start() { if (!started) { started = true; void load(); } }
  function stop() { started = false; generation++; clearTimeout(timer); }
  async function action(name: string, body: unknown = {}) {
    generation++; clearTimeout(timer);
    try {
      const res = await fetch(`/api/access/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
      const value = await res.json();
      if (!res.ok) throw new AccessActionError(typeof value.error === 'string' ? value.error : 'Please try again.', value.recoveryVerified === true);
      return value;
    } finally { await load(); }
  }
  return { status, error, admitted, plan, proPrompt, allows, requirePro, load, start, stop, action };
});
