import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';

type OverlayKind = 'dialog' | 'popover';
interface OverlayLayer { id: symbol; kind: OverlayKind; zIndex: number }
const layers = shallowRef<OverlayLayer[]>([]);
let nextLayer = 200;

export const hasModalOverlay = computed(() => layers.value.some(layer => layer.kind === 'dialog'));

/** Order body portals together, above the dock and status notices. A layer keeps
 * its number for the whole opening: Reka caches the content's initial z-index
 * on its positioning wrapper, so renumbering existing layers would split them. */
export function useOverlayLayer(active: () => boolean, kind: OverlayKind = 'popover') {
  const id = Symbol('overlay');
  const zIndex = ref(0);
  function remove() { layers.value = layers.value.filter(layer => layer.id !== id); }
  watch(active, open => {
    remove();
    if (open) {
      zIndex.value = nextLayer;
      nextLayer += 10;
      layers.value = [...layers.value, { id, kind, zIndex: zIndex.value }];
    }
  }, { immediate: true, flush: 'sync' });
  onScopeDispose(remove);
  // Keep older popovers mounted during a modal transaction. Their inputs and
  // opener are restored on Cancel instead of losing the operator's place.
  const covered = computed(() => layers.value.some(layer => layer.kind === 'dialog' && layer.zIndex > zIndex.value));
  return { zIndex, covered };
}
