<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import type { Item } from '@/types';
import { fontsReady, fontVersion } from '@/lib/fonts';
import { drawPresentationText } from '@/lib/presentation-slide';
import { slideFonts } from '@/lib/slide-text';
const props = defineProps<{ item: Item; prayerLabel?: string }>();
const canvas = ref<HTMLCanvasElement>();
const description = computed(() => [props.prayerLabel && `Prayer ${props.prayerLabel}`, props.item.title, props.item.body, props.item.reference].filter(Boolean).join('\n'));
let turn = 0;
async function paint() {
  // A font that is not here yet keeps the words as they were for a moment, rather than showing them in another one.
  const mine = ++turn, fonts = fontsReady(slideFonts(props.item));
  if (fonts) await fonts;
  const ctx = canvas.value?.getContext('2d');
  if (!ctx || mine !== turn) return;
  ctx.clearRect(0, 0, 1920, 1080);
  drawPresentationText(ctx, props.item, { prayerLabel: props.prayerLabel });
}
watch(() => [props.item, props.prayerLabel, fontVersion.value], paint, { deep: true, flush: 'post' });
onMounted(paint);
onBeforeUnmount(() => { turn++; });
</script>
<template><canvas ref="canvas" width="1920" height="1080" class="presentation-text-canvas" role="img" :aria-label="description" /></template>
<style scoped>.presentation-text-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}</style>
