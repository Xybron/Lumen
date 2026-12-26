<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { useDesk } from '../state/desk';
import { useLayer } from '../state/layer';
import { words } from '../words';

/** Comes up from the thumb's side and covers the page. Back, Escape, the cross and a tap beside it close it. */
defineProps<{ title: string; text?: string }>();
const emit = defineEmits<{ close: [] }>();
const { layers, sheets, pressed } = useDesk(), panel = ref<HTMLElement>(), before = pressed.value;
useLayer(layers, () => true, () => emit('close'));
function keep(event: KeyboardEvent) {
  if (event.key === 'Escape') { emit('close'); return; }
  if (event.key !== 'Tab') return;
  const stops = [...panel.value!.querySelectorAll<HTMLElement>('button, input')], at = stops.indexOf(document.activeElement as HTMLElement);
  if (event.shiftKey ? at > 0 : at < stops.length - 1) return;
  event.preventDefault(); stops.at(event.shiftKey ? -1 : 0)?.focus();
}
onMounted(() => { sheets.value++; panel.value!.focus({ preventScroll: true }); });
onBeforeUnmount(() => { sheets.value--; void nextTick(() => before?.isConnected && before.focus({ preventScroll: true })); });
</script>

<template>
  <Teleport to="#remote-sheets">
    <div class="sheet-back" @click.self="emit('close')">
      <section ref="panel" class="sheet" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1" @keydown="keep">
        <header><slot name="mark" /><div><h2 dir="auto">{{ title }}</h2><p v-if="text" dir="auto">{{ text }}</p></div><button type="button" class="icon-btn" :aria-label="words.close" @click="emit('close')"><X :size="20" /></button></header>
        <div class="sheet-body"><slot /></div>
      </section>
    </div>
  </Teleport>
</template>
