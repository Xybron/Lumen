<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ClipFormat } from '../../../../shared/clips';
import { drawTitle, type CaptionContext, type TitleStyle } from '../../../../shared/caption-render.js';
import { captionFontsLoaded, loadCaptionFonts } from '@/lib/caption-fonts';
import { exportBox } from '@/lib/clip-render';

// A text item with a bundled font, drawn by the export's own title renderer.
const props = defineProps<{ item: TitleStyle; format: ClipFormat; width: number; height: number }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const box = computed(() => exportBox(props.format, props.width, props.height));
function draw() {
  const element = canvas.value, context = element?.getContext('2d');
  if (!element || !context) return;
  const { width, height, frameHeight } = box.value;
  if (element.width !== width || element.height !== height) { element.width = width; element.height = height; } else context.clearRect(0, 0, width, height);
  drawTitle(context as unknown as CaptionContext, props.item, width, height, frameHeight);
}
watch(() => [props.item.text, props.item.font, props.item.fontSize, props.item.fontWeight, props.item.color, props.item.background, props.item.align, props.item.label?.text, props.item.label?.color, box.value, captionFontsLoaded.value], draw);
onMounted(() => { draw(); void loadCaptionFonts(); });
</script>

<template>
  <canvas ref="canvas" class="title-canvas" aria-hidden="true" />
</template>

<style scoped>
.title-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
