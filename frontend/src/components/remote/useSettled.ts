import { onScopeDispose, ref, watch } from 'vue';

/** False for a moment after `moved` has another value, so that a tap meant for what was there before does nothing. */
export function useSettled(moved: () => string | number, still = false) {
  const settled = ref(still);
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(moved, () => { settled.value = false; clearTimeout(timer); timer = setTimeout(() => { settled.value = true; }, 600); }, { immediate: !still });
  onScopeDispose(() => clearTimeout(timer));
  return settled;
}
