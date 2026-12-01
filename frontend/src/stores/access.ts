import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { AccessStatus } from '../../../shared/distribution.js';
export const useAccessStore = defineStore('access', () => {
  const status = ref<AccessStatus | null>(null), error = ref('');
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
      if (!res.ok) throw new Error(typeof value.error === 'string' ? value.error : 'Please try again.');
      return value;
    } finally { await load(); }
  }
  return { status, error, load, start, stop, action };
});
