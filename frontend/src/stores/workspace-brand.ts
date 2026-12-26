import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { WorkspaceBrand } from '../../../shared/workspace-settings';
import { subscribeWs, useConnection } from '@/lib/ws';

const CACHE_KEY = 'lumen.workspace';
const nothing = (): WorkspaceBrand => ({ name: '', location: '', logo: null, tile: null });

function kept(): WorkspaceBrand {
  try { return { ...nothing(), ...JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Partial<WorkspaceBrand> }; }
  catch { return nothing(); }
}

/** The church's name, location and logo for every place that shows the workspace, also before
 * anyone signs in. It starts with what this browser saw last, so a logo never flashes in. */
export const useWorkspaceBrandStore = defineStore('workspace-brand', () => {
  const brand = ref<WorkspaceBrand>(kept());
  const name = computed(() => brand.value.name || 'Church workspace');
  let asked = 0, started = false;

  async function load() {
    const request = ++asked;
    try {
      const response = await fetch('/api/workspace/brand', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const value = response.ok ? await response.json() as WorkspaceBrand : null;
      if (!value || typeof value.name !== 'string' || request !== asked) return;
      brand.value = value;
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(value)); } catch { /* Private mode: it is read again next time. */ }
    } catch { /* What was known still stands. A reconnect or the next change asks again. */ }
  }
  /** Whoever shows the workspace calls this. It asks once, then hears of every change. */
  function start() {
    if (started) return;
    started = true;
    subscribeWs(message => { if (message.t === 'workspace-updated') void load(); });
    watch(useConnection(), state => { if (state === 'online') void load(); });
    void load();
  }
  return { brand, name, load, start };
});
