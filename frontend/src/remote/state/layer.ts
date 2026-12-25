import { onScopeDispose, watch } from 'vue';
import type { Layers } from './layers';

/** While `open`, Android's Back closes this first. Open it from a tap. */
export function useLayer(layers: Layers, open: () => boolean, close: () => void) {
  let gone: (() => void) | null = null;
  const end = () => { const now = gone; gone = null; now?.(); };
  watch(open, now => { if (!now) end(); else gone ??= layers.push(() => { gone = null; close(); }); }, { immediate: true, flush: 'sync' });
  onScopeDispose(end);
}
