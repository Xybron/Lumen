<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ClipCaptions, ClipFormat } from '../../../../shared/clips';
import { drawCaption, type CaptionContext } from '../../../../shared/caption-render.js';
import { activeCaption } from '@/lib/clip-captions';
import { captionFontsLoaded, loadCaptionFonts } from '@/lib/caption-fonts';
import { exportBox } from '@/lib/clip-render';

// Draws at the export's pixel size with the export's renderer, then scales to fit.
const props = defineProps<{ captions: ClipCaptions; localMs: number; format: ClipFormat; width: number; height: number }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const box = computed(() => exportBox(props.format, props.width, props.height));
const state = computed(() => activeCaption(props.captions, props.localMs));
const key = computed(() => `${state.value.segment?.id ?? ''}:${state.value.active}`);
function draw() {
  const element = canvas.value, context = element?.getContext('2d');
  if (!element || !context) return;
  const { width, height, frameHeight } = box.value;
  if (element.width !== width || element.height !== height) { element.width = width; element.height = height; } else context.clearRect(0, 0, width, height);
  const segment = state.value.segment;
  if (segment) drawCaption(context as unknown as CaptionContext, segment.words, state.value.active, props.captions.style, width, height, frameHeight);
}
watch(key, draw);
watch(() => props.captions, draw, { deep: true });
watch([box, captionFontsLoaded], draw);
onMounted(() => { draw(); void loadCaptionFonts(); });
</script>

<template>
  <canvas ref="canvas" class="caption-canvas" aria-hidden="true" />
</template>

<style scoped>
.caption-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
