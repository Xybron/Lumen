<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { ClipCaptionStyle } from '../../../../shared/clips';
import { drawCaption, type CaptionContext } from '../../../../shared/caption-render.js';
import { captionFontsLoaded, loadCaptionFonts } from '@/lib/caption-fonts';

// A caption template's sample, drawn by the renderer the export uses.
const props = defineProps<{ captionStyle: ClipCaptionStyle }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const SAMPLE = [{ text: 'God' }, { text: 'is' }, { text: 'good' }];
function draw() {
  const context = canvas.value?.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, 300, 120);
  drawCaption(context as unknown as CaptionContext, SAMPLE, 1, { ...props.captionStyle, fontSize: 64 }, 300, 120, 540);
}
watch(() => [props.captionStyle, captionFontsLoaded.value], draw, { deep: true });
onMounted(() => { draw(); void loadCaptionFonts(); });
</script>

<template>
  <canvas ref="canvas" class="template-tile" width="300" height="120" aria-hidden="true" />
</template>

<style scoped>
.template-tile { display: block; width: 100%; aspect-ratio: 5 / 2; border-radius: 7px; background: linear-gradient(135deg, #454b54, #1d2024 70%); }
</style>
