<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { SlideshowPlayer, paintSlideshow } from '@/lib/studio/slideshow';
import { mediaAssetUrl } from '@/lib/studio/media-library';
import { layerMediaCss } from '@/lib/studio/layer-crop';
import type { SceneLayer, StudioSource } from '../../../../shared/production';

const props = defineProps<{
  source: StudioSource;
  layer?: SceneLayer;
  animate?: boolean;
  posterForMedia?: (path: string | undefined, kind: 'image' | 'video') => string | undefined;
}>();

const canvasRef = ref<HTMLCanvasElement>();
const player = new SlideshowPlayer();
const imageCache = new Map<string, HTMLImageElement>();
let raf = 0;
let lastDrawAt = 0;

const firstSlide = computed(() => props.source.slideshow?.slides[0]);
const staticUrl = computed(() => {
  const path = firstSlide.value?.url;
  if (!path) return undefined;
  return props.posterForMedia ? props.posterForMedia(path, 'image') : mediaAssetUrl(path);
});
const staticCaption = computed(() => {
  const cfg = props.source.slideshow;
  const slide = firstSlide.value;
  if (!cfg?.showCaptions || !slide) return null;
  const eyebrow = slide.eyebrow?.trim();
  const title = slide.title?.trim();
  const subtitle = slide.subtitle?.trim();
  if (!eyebrow && !title && !subtitle) return null;
  return { eyebrow, title, subtitle, position: cfg.captionPosition };
});
const staticScrim = computed(() => props.source.slideshow?.scrim ?? 'subtle');

function getImage(url: string): HTMLImageElement {
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    img.addEventListener('load', () => {
      if (props.animate) renderOnce(performance.now());
    });
    imageCache.set(url, img);
  }
  return img;
}

function renderOnce(now: number) {
  const canvas = canvasRef.value;
  if (!canvas || props.source.kind !== 'slideshow' || !props.source.slideshow?.slides.length) return;
  const rect = canvas.getBoundingClientRect();
  const targetW = Math.max(320, Math.min(1280, Math.round((rect.width || 640) * Math.min(window.devicePixelRatio || 1, 2))));
  const targetH = Math.max(180, Math.min(720, Math.round((rect.height || 360) * Math.min(window.devicePixelRatio || 1, 2))));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const frame = player.sample(props.source, now);
  if (frame) {
    for (const url of frame.preloadUrls) getImage(mediaAssetUrl(url));
  }
  paintSlideshow(ctx, props.source, frame, getImage, canvas.width, canvas.height, props.layer?.mediaFrame);
}

function tick(now: number) {
  if (!props.animate) {
    raf = 0;
    return;
  }
  // Smooth ~30fps matches the Studio compositor while keeping editor CPU cool.
  if (now - lastDrawAt >= 32) {
    lastDrawAt = now;
    renderOnce(now);
  }
  raf = requestAnimationFrame(tick);
}

function startLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (!props.animate) return;
  lastDrawAt = 0;
  renderOnce(performance.now());
  raf = requestAnimationFrame(tick);
}

watch(() => props.animate, () => startLoop());
watch(() => props.source, () => {
  if (props.animate) renderOnce(performance.now());
}, { deep: true });
watch(() => props.layer?.mediaFrame, () => {
  if (props.animate) renderOnce(performance.now());
}, { deep: true });

onMounted(() => {
  if (props.animate) startLoop();
});

onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf);
  imageCache.clear();
});
</script>

<template>
  <div class="slideshow-poster" :data-scrim="staticScrim">
    <canvas v-if="animate" ref="canvasRef" class="slideshow-canvas" />
    <template v-else-if="staticUrl">
      <img class="slideshow-static-img" :src="staticUrl" :style="layer ? layerMediaCss(layer) : undefined" loading="lazy" decoding="async" draggable="false" alt="" />
      <div v-if="staticScrim !== 'none'" class="slideshow-static-scrim" :class="{ strong: staticScrim === 'strong' }" />
      <div v-if="staticCaption" class="slideshow-static-caption" :class="`pos-${staticCaption.position}`">
        <span v-if="staticCaption.eyebrow" class="sc-eyebrow">{{ staticCaption.eyebrow }}</span>
        <strong v-if="staticCaption.title" class="sc-title">{{ staticCaption.title }}</strong>
        <small v-if="staticCaption.subtitle" class="sc-sub">{{ staticCaption.subtitle }}</small>
      </div>
    </template>
    <div v-else class="slideshow-empty">
      <span>{{ source.name }}</span>
    </div>
  </div>
</template>

<style scoped>
.slideshow-poster {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #090b10;
}
.slideshow-canvas,
.slideshow-static-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.slideshow-static-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(6, 8, 13, 0) 35%, rgba(6, 8, 13, 0.72) 100%);
  pointer-events: none;
}
.slideshow-static-scrim.strong {
  background: linear-gradient(180deg, rgba(6, 8, 13, 0.14) 22%, rgba(6, 8, 13, 0.88) 100%);
}
.slideshow-static-caption {
  position: absolute;
  left: 5%;
  bottom: 8%;
  max-width: 60%;
  display: flex;
  flex-direction: column;
  gap: 0.4cqw;
  text-align: left;
  color: #fff;
  text-shadow: 0 0.2cqw 1cqw rgba(0, 0, 0, 0.65);
  pointer-events: none;
}
.slideshow-static-caption.pos-bottom-center {
  left: 11%;
  right: 11%;
  max-width: none;
  align-items: center;
  text-align: center;
}
.slideshow-static-caption.pos-top-left {
  bottom: auto;
  top: 8%;
}
.sc-eyebrow {
  font-size: 1.25cqw;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #ddfb73;
}
.sc-title {
  font-size: 3cqw;
  font-weight: 700;
  line-height: 1.15;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sc-sub {
  font-size: 1.55cqw;
  color: rgba(255, 255, 255, 0.82);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.slideshow-empty {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--text-muted);
  font-size: 2.6cqw;
}
</style>
