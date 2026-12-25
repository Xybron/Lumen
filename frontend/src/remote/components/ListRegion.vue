<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { RemoteArea } from '../../../../shared/remote-control.js';
import { useDesk } from '../state/desk';
import NoticeStack from './NoticeStack.vue';

/** The only part of a page that scrolls. Notices lie over its end, and it can always be scrolled clear of them.
 * What stands above it scrolls along on a small page, which hasn't the height for both. */
defineProps<{ area: RemoteArea; label: string }>();
const { view } = useDesk(), small = computed(() => view.layout.value === 'small'), scroller = ref<HTMLElement>(), over = ref<HTMLElement>();
let watcher: ResizeObserver | undefined, covered = 0;
/** Room for them comes at once. It goes again only as far as nothing in view moves, and the rest once someone scrolls up. */
function fit() {
  const box = scroller.value, need = over.value?.offsetHeight ?? 0;
  if (!box || need === covered) return; // A list that is gone still reports a scroll.
  covered = Math.max(need, covered - Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop));
  box.style.setProperty('--covered', `${covered}px`);
}
onMounted(() => { watcher = new ResizeObserver(fit); watcher.observe(over.value!); });
onBeforeUnmount(() => watcher?.disconnect());
defineExpose({ scroller });
</script>

<template>
  <slot v-if="!small" name="above" />
  <div class="list-region">
    <div ref="scroller" class="list-scroll" role="region" :aria-label="label" @scroll.passive="fit"><slot v-if="small" name="above" /><slot /></div>
    <div ref="over" class="over-list"><NoticeStack :area="area" /></div>
  </div>
</template>
