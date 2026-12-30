<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { backgroundCss, SMALL_BACKGROUND } from '@/lib/background-art';
import { observePosterWidth, POSTER_SCALE, POSTER_WIDTH } from '@/lib/studio/poster-scale';
import { sampleAnimation } from '@/lib/studio/animation';
import { ensureScenePosterMedia, scenePosterMedia } from '@/lib/studio/scene-poster-media';
import { drawnWeight } from '@/lib/fonts';
import { textCss, transformText } from '@/lib/studio/text-style';
import { textPaddingForLayer } from '@/lib/studio/text-padding';
import { layerClipPathCss, layerMediaCss } from '@/lib/studio/layer-crop';
import ChannelPoster from './ChannelPoster.vue';
import SlideshowPoster from './SlideshowPoster.vue';
import TimerFace from '@/components/timer/TimerFace.vue';
import { useContentStore } from '@/stores/content';
import type { Item } from '@/types';
import type { SceneLayer, StudioScene, StudioSource } from '../../../../shared/production';
const props = withDefaults(defineProps<{ scene: StudioScene; sources?: StudioSource[]; animationTime?: number | null; animationLayerId?: string | null;
  channels?: Record<string, { item?: Item; textChannel: boolean; notesChannel?: boolean }>; posterForMedia?: (path: string | undefined, kind: 'image' | 'video') => string | undefined;
  sourceStills?: Readonly<Record<string, string>>;
  previewMedia?: boolean; streamForSource?: (id: string) => MediaStream | null }>(), { animationTime: null, animationLayerId: null, previewMedia: false });
// Lay out at design size and scale the whole scene, so text wraps exactly as
// Program draws it (see poster-scale.ts). cqw units resolve to design pixels.
const root = ref<HTMLElement>(), scale = ref(0);
let unobserve: (() => void) | undefined;
onMounted(() => {
  const element = root.value!;
  scale.value = element.clientWidth / POSTER_WIDTH;
  unobserve = observePosterWidth(element, width => { scale.value = width / POSTER_WIDTH; });
});
onBeforeUnmount(() => unobserve?.());
provide(POSTER_SCALE, scale);
const background = computed(() => backgroundCss(props.scene.backgroundGradient, scale.value * POSTER_WIDTH * window.devicePixelRatio <= SMALL_BACKGROUND) ?? props.scene.background);
// The immediate poster watcher evaluates layers (and timerId) during setup.
const content = useContentStore();
const layers = computed(() => props.scene.layers.filter(layer => {
  if (!layer.visible) return false;
  const channel = channelFor(layer.sourceId);
  return timerId(layer.sourceId) || !channel || !!channel.item || !(channel.textChannel || channel.notesChannel || layer.channelStyle === 'overlay');
}));
// Design/offline previews use the same static catalog as scene cards. Motion
// belongs to the renderer; mounting a card must never start a video decoder.
watch(() => props.posterForMedia ? [] : layers.value.flatMap(layer => layer.mediaBackground ? [layer.mediaBackground.url] : []),
  paths => ensureScenePosterMedia(paths), { immediate: true });
function backgroundPoster(layer: SceneLayer) {
  const background = layer.mediaBackground;
  return background ? (props.posterForMedia ?? scenePosterMedia)(background.url, background.kind) : undefined;
}
function sourceFor(id?: string) { return props.sources?.find(source => source.id === id); }
function timerId(id?: string) { const source = sourceFor(id); return source?.kind === 'channel' && content.channels.some(channel => channel.id === source.channelId && channel.kind === 'timer') ? source.channelId : undefined; }
function channelFor(id?: string) { const source = sourceFor(id); return source?.kind === 'channel' && source.channelId ? props.channels?.[source.channelId] : undefined; }
function mediaUrl(id?: string) { const source = sourceFor(id); return source?.url ? props.posterForMedia && source.kind === 'image' ? props.posterForMedia(source.url, 'image') : `/${source.url.replace(/^\//, '')}` : undefined; }
function stream(id?: string) { return id ? props.streamForSource?.(id) ?? null : null; }
function textAreaStyle(layer: SceneLayer) {
  const insets = textPaddingForLayer(layer), width = layer.width * 19.2, height = layer.height * 10.8;
  const alignment = layer.verticalAlign === 'top' ? 'flex-start' : layer.verticalAlign === 'bottom' ? 'flex-end' : 'center';
  return { top: insets.top / height * 100 + '%', right: insets.right / width * 100 + '%',
    bottom: insets.bottom / height * 100 + '%', left: insets.left / width * 100 + '%',
    alignItems: layer.textPadding ? `safe ${alignment}` : alignment,
    overflow: layer.textPadding ? 'hidden' : 'visible', overflowWrap: layer.textPadding ? 'anywhere' as const : 'normal' as const };
}
function styleFor(layer: SceneLayer) {
  const pose = sampleAnimation(layer.animation, props.animationLayerId && props.animationLayerId !== layer.id ? null : props.animationTime);
  const clipPath = layerClipPathCss(layer);
  return {
    left: layer.x + pose.x / 19.2 + '%', top: layer.y + pose.y / 10.8 + '%', width: layer.width + '%', height: layer.height + '%', opacity: layer.opacity * pose.opacity,
    transform: `rotate(${pose.rotation}deg) scale(${pose.scale})`, transformOrigin: 'center',
    color: layer.color, fontSize: layer.fontSize / 19.2 + 'cqw', fontWeight: drawnWeight(layer.fontFamily, layer.fontWeight),
    alignItems: layer.kind === 'text' && layer.verticalAlign === 'top' ? 'flex-start' : layer.kind === 'text' && layer.verticalAlign === 'bottom' ? 'flex-end' : 'center',
    textAlign: layer.align, justifyContent: layer.align === 'left' ? 'flex-start' : layer.align === 'right' ? 'flex-end' : 'center',
    borderRadius: clipPath ? undefined : layer.radius / 19.2 + 'cqw',
    clipPath,
  };
}
</script>
<template>
  <div ref="root" class="scene-poster" :style="{ background }" aria-hidden="true">
   <div class="scene-poster-stage" :style="{ transform: `scale(${scale})` }">
    <div v-for="layer in layers" :key="layer.id" class="poster-layer" :data-layer-id="layer.id" :style="styleFor(layer)">
      <div class="layer-fill" :style="{ background: layer.background, backgroundImage: layer.backgroundGradient || undefined, opacity: layer.fillOpacity ?? 1 }">
      <img v-if="layer.mediaBackground && backgroundPoster(layer)" class="layer-media-background" :src="backgroundPoster(layer)" :style="{ objectFit: layer.mediaBackground.fit, objectPosition: `${(layer.mediaBackground.position?.x ?? .5) * 100}% ${(layer.mediaBackground.position?.y ?? .5) * 100}%`, filter: `brightness(${1 - layer.mediaBackground.dim})` }" loading="lazy" decoding="async" draggable="false" alt="" />
      </div>
      <span v-if="layer.kind === 'text' && !layer.textPadding" :style="textCss(layer)">{{ transformText(layer.text, layer) }}</span>
      <div v-else-if="layer.kind === 'text'" class="poster-text-area" :style="textAreaStyle(layer)"><span :style="textCss(layer)">{{ transformText(layer.text, layer) }}</span></div>
      <TimerFace v-else-if="timerId(layer.sourceId)" :channel-id="timerId(layer.sourceId)!" :only="layer.channelStyle === 'overlay'" :color="layer.channelStyle === 'overlay' && layer.timerUseChannelStyle === false ? layer.color : undefined" />
      <ChannelPoster v-else-if="channelFor(layer.sourceId)?.item" class="poster-channel" :item="channelFor(layer.sourceId)!.item!" :layer="layer" :overlay="channelFor(layer.sourceId)!.textChannel || layer.channelStyle === 'overlay'" :poster-for-media="posterForMedia" />
      <template v-else-if="channelFor(layer.sourceId)" />
      <img v-else-if="layer.sourceId && ['camera', 'screen'].includes(sourceFor(layer.sourceId)?.kind ?? '') && sourceStills?.[layer.sourceId]" class="scene-source-still" :data-source-id="layer.sourceId" :src="sourceStills[layer.sourceId]" :style="layerMediaCss(layer)" decoding="async" draggable="false" alt="" />
      <img v-else-if="sourceFor(layer.sourceId)?.kind === 'image' && mediaUrl(layer.sourceId)" :src="mediaUrl(layer.sourceId)" :style="layerMediaCss(layer)" loading="lazy" decoding="async" draggable="false" alt="" />
      <SlideshowPoster v-else-if="sourceFor(layer.sourceId)?.kind === 'slideshow'" :source="sourceFor(layer.sourceId)!" :layer="layer" :animate="previewMedia" :poster-for-media="posterForMedia" />
      <img v-else-if="!previewMedia && sourceFor(layer.sourceId)?.kind === 'video' && posterForMedia?.(sourceFor(layer.sourceId)?.url, 'video')" :src="posterForMedia(sourceFor(layer.sourceId)?.url, 'video')" :style="layerMediaCss(layer)" loading="lazy" decoding="async" draggable="false" alt="" />
      <video v-else-if="previewMedia && sourceFor(layer.sourceId)?.kind === 'video'" :src="mediaUrl(layer.sourceId)" :style="layerMediaCss(layer)" muted autoplay loop playsinline />
      <video v-else-if="previewMedia && stream(layer.sourceId)" :srcObject="stream(layer.sourceId)" :style="layerMediaCss(layer)" muted autoplay playsinline />
      <div v-else-if="layer.kind === 'source'" class="source-placeholder" :class="{ 'channel-overlay-placeholder': sourceFor(layer.sourceId)?.kind === 'channel' && layer.channelStyle === 'overlay' }"><span>{{ sourceFor(layer.sourceId)?.name ?? 'Source' }}<small v-if="previewMedia">{{ sourceFor(layer.sourceId)?.kind === 'channel' && layer.channelStyle === 'overlay' ? 'Channel overlay · content updates from its channel' : 'Source placeholder · live output is unchanged' }}</small></span></div>
    </div>
   </div>
  </div>
</template>
<style scoped>
.scene-poster { position: absolute; inset: 0; overflow: hidden; }
.scene-poster-stage { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; transform-origin: 0 0; container-type: inline-size; }
.poster-layer { position: absolute; display: flex; align-items: center; overflow: hidden; line-height: 1.24; }
.poster-layer > span { position: relative; z-index: 1; white-space: pre-wrap; padding: 0 .4cqw; width: 100%; }
.poster-text-area { position: absolute; display: flex; z-index: 1; min-width: 0; min-height: 0; }
.poster-text-area > span { position: relative; white-space: pre-wrap; width: 100%; flex-shrink: 0; }
.poster-layer img, .poster-layer video { width: 100%; height: 100%; }
.layer-fill, .layer-media-background { position: absolute; inset: 0; pointer-events: none; }
.layer-media-dim { background: #000; }
.poster-channel { z-index: 1; }
.source-placeholder { position: relative; width: 100%; height: 100%; background: #12191c; display: grid; place-items: center; font-size: 3cqw; color: var(--text-muted); }
.source-placeholder small { display: block; margin-top: .6cqw; font-size: 1.7cqw; opacity: .7; }
.channel-overlay-placeholder { background: transparent; color: inherit; font-size: inherit; text-align: inherit; }
.channel-overlay-placeholder small { font-size: .8em; }
</style>
