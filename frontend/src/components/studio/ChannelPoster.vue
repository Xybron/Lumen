<script setup lang="ts">
import { computed, inject } from 'vue';
import { backgroundCss, SMALL_BACKGROUND } from '@/lib/background-art';
import { channelText } from '@/lib/studio/channel-overlay';
import { drawnWeight } from '@/lib/fonts';
import { channelPosterLayout, slidePosterLayout, scripturePosterLayout, lyricsPosterLayout } from '@/lib/studio/channel-poster-layout';
import { POSTER_SCALE } from '@/lib/studio/poster-scale';
import { textCss } from '@/lib/studio/text-style';
import { hasStructuredPresentation, presentationFrame } from '@/lib/presentation-slide';
import type { Item } from '@/types';
import type { SceneLayer } from '../../../../shared/production';

const props = defineProps<{ item: Item; layer: SceneLayer; overlay: boolean; posterForMedia?: (path: string | undefined, kind: 'image' | 'video') => string | undefined }>();
const designed = computed(() => {
  if (!props.overlay) return null;
  const render = props.item.type === 'scripture' && props.layer.scripture ? scripturePosterLayout
    : props.item.type === 'lyrics' && props.layer.lyrics ? lyricsPosterLayout : null;
  return render?.(props.item, props.layer, props.layer.width * 19.2, props.layer.height * 10.8) ?? null;
});
const slide = computed(() => !props.overlay && hasStructuredPresentation(props.item));
// A slide reflows to the layer's shape exactly as Program draws it (compositor);
// an overlay is laid out in the layer's own pixels.
const frame = computed(() => props.overlay ? { width: props.layer.width * 19.2, height: props.layer.height * 10.8 }
  : presentationFrame(props.layer.width * 19.2, props.layer.height * 10.8));
const slideBlocks = computed(() => slide.value ? slidePosterLayout(props.item, frame.value) : []);
// Measuring is event-driven, at design resolution. No resize loop, playback
// engine, media stream, or animation frame is needed for a sidebar thumbnail.
const layout = computed(() => {
  const item = props.item, layer = props.layer, { width, height } = frame.value;
  return channelPosterLayout(item, width, height,
    props.overlay ? layer.fontSize : ({ sm: 42, md: 54, lg: 68, xl: 82, '2xl': 100 })[item.typography?.size ?? 'lg'],
    props.overlay ? layer.fontWeight : item.typography?.weight ?? 500, props.overlay ? layer : {});
});
const posterScale = inject(POSTER_SCALE, null);
const small = computed(() => !!posterScale && props.layer.width * 19.2 * posterScale.value * window.devicePixelRatio <= SMALL_BACKGROUND);
const visual = computed(() => ['image', 'video'].includes(props.item.type));
const background = computed(() => props.item.background);
const image = computed(() => {
  const bg = background.value;
  if (props.overlay && !visual.value || !bg || !['image', 'video'].includes(bg.kind)) return;
  return props.posterForMedia?.(bg.src, bg.kind as 'image' | 'video');
});
const width = computed(() => frame.value.width);
const height = computed(() => frame.value.height);
// Frame pixels to scene pixels: 1 for an overlay, the reflow scale for a slide.
const scale = computed(() => props.overlay ? 1 : props.layer.width * 19.2 / frame.value.width);
const align = computed(() => props.overlay ? props.layer.align : props.item.typography?.align ?? 'center');
const backgroundStyle = computed(() => props.overlay ? {} : {
  background: background.value?.kind === 'gradient' ? backgroundCss(background.value.gradient, small.value) : background.value?.color ?? '#121820',
  color: props.item.color ?? '#ffffff',
});
const textClip = computed(() => {
  if (!props.overlay || !props.layer.textPadding) return {};
  const inset = designed.value?.insets ?? layout.value.insets;
  return { clipPath: `inset(${inset.top / height.value * 100}% ${inset.right / width.value * 100}% ${inset.bottom / height.value * 100}% ${inset.left / width.value * 100}%)` };
});
</script>

<template>
  <div class="poster-channel" :class="{ 'is-overlay': overlay }" :style="backgroundStyle" :data-item-id="item.id">
    <img v-if="image" :src="image" :style="{ objectFit: overlay ? layer.fit : background?.fit ?? 'cover' }" loading="lazy" decoding="async" draggable="false" alt="" />
    <div v-if="!overlay && background?.overlayOpacity" class="poster-shade" :style="{ opacity: background.overlayOpacity }" />
    <div v-if="slide" class="poster-channel-text-region">
      <div v-for="(block, i) in slideBlocks" :key="i" class="poster-channel-text" :style="{
        ...textCss(block.style, scale), left: (block.x - (block.align === 'center' ? block.width / 2 : block.align === 'right' ? block.width : 0)) / width * 100 + '%',
        width: block.width / width * 100 + '%', top: block.y / height * 100 + '%',
        fontSize: block.fontSize * scale / 19.2 + 'cqw', lineHeight: block.lineHeight / block.fontSize,
        fontWeight: drawnWeight(block.style.fontFamily, block.weight), color: block.color, textAlign: block.align,
      }">{{ block.lines.join('\n') }}</div>
    </div>
    <div v-else-if="designed" class="poster-channel-text-region" :style="textClip">
      <div v-for="block in designed.blocks" :key="block.key" class="poster-channel-text" :data-scripture-element="item.type==='scripture' ? block.key : undefined" :data-lyrics-element="item.type==='lyrics' ? block.key : undefined" :style="{
        ...textCss(block.style), left: block.x / width * 100 + '%', top: block.y / height * 100 + '%', width: block.width / width * 100 + '%',
        fontSize: block.style.fontSize / 19.2 + 'cqw', fontWeight: drawnWeight(block.style.fontFamily, block.style.fontWeight), lineHeight: block.lineHeight / block.style.fontSize,
        color: block.style.color, textAlign: block.style.align,
      }">{{ block.lines.join('\n') }}</div>
    </div>
    <div v-else-if="!visual" class="poster-channel-text-region" :style="textClip">
      <div v-for="(block, i) in layout.blocks" :key="i" class="poster-channel-text" :style="{
        ...textCss(overlay ? layer : {}, scale),
        left: layout.insets.left / width * 100 + '%', width: layout.contentWidth / width * 100 + '%', top: block.top / height * 100 + '%',
        fontSize: block.fontSize * scale / 19.2 + 'cqw', lineHeight: block.lineHeight / block.fontSize,
        fontWeight: overlay ? drawnWeight(layer.fontFamily, block.fontWeight) : block.fontWeight, opacity: block.opacity, textAlign: align,
      }">{{ block.lines.join('\n') }}</div>
    </div>
    <span v-else-if="!image" class="poster-video-name">{{ item.title || channelText(item) || 'Video' }}</span>
  </div>
</template>

<style scoped>
.poster-channel { position: absolute; inset: 0; overflow: hidden; }
.poster-channel img,.poster-shade { position: absolute; inset: 0; width: 100%; height: 100%; }
.poster-shade { background: #000; }
/* Lines arrive already wrapped by the same layout Program uses. Re-wrapping
   them here would add a line whenever small-size text renders a hair wider. */
.poster-channel-text { position: absolute; white-space: pre; }
.poster-channel-text-region { position: absolute; inset: 0; }
.poster-video-name { position: absolute; inset: 0; display: grid; place-items: center; padding: 5%; text-align: center; font-size: 2.4cqw; color: #a5b2b9; background: #12191c; }
</style>
