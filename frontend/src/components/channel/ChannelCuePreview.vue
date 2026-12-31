<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import type { LiveCue } from '../../../../shared/worship';

// A readable content proof, not a miniature scene or a source of display styles.
// The box has one size for every text: the reference stays on its first line,
// longer text scrolls below it, and each new verse or part starts at the top.
const props = defineProps<{ cue?: LiveCue | null }>();
const text = ref<HTMLElement>(), more = ref(false);
const lyrics = computed(() => props.cue?.selection.kind === 'lyrics');
const heading = computed(() => props.cue ? props.cue.reference || props.cue.title : '');
const song = computed(() => lyrics.value && props.cue?.reference ? props.cue.title : '');
function measure() { const box = text.value; more.value = !!box && box.scrollHeight - box.scrollTop - box.clientHeight > 4; }
useResizeObserver(text, measure);
watch(() => [props.cue?.reference, props.cue?.title, props.cue?.text], () => {
  if (text.value) text.value.scrollTop = 0;
  measure();
}, { flush: 'post' });
</script>

<template>
  <div class="w-preview cue-box" :class="{ 'has-more': more }">
    <template v-if="cue">
      <p class="cue-box-heading" :title="song ? `${heading} · ${song}` : heading"><b>{{ heading }}</b><span v-if="song">{{ song }}</span></p>
      <div ref="text" class="cue-box-text" @scroll.passive="measure">
        <p>{{ cue.text }}</p>
        <small v-if="lyrics && cue.attribution">{{ cue.attribution }}</small>
      </div>
    </template>
    <slot v-else />
  </div>
</template>
