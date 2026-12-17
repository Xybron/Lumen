<script setup lang="ts">
import { computed } from 'vue';
import type { ClipCaptions } from '../../../../shared/clips';
import { activeCaption, captionFontPx } from '@/lib/clip-captions';

// Mirrors the export's caption renderer (see ClipCaptionStyle in shared/clips.d.ts).
const props = defineProps<{ captions: ClipCaptions; localMs: number; frameHeight: number; boxWidth: number; boxHeight: number }>();
const state = computed(() => activeCaption(props.captions, props.localMs));
const transparent = (value: string) => value.length === 9 && value.endsWith('00');
// A phrase too tall for its box shrinks exactly as the export shrinks it.
const fontPx = computed(() => state.value.segment ? captionFontPx(state.value.segment, props.captions.style, props.boxWidth, props.boxHeight, props.frameHeight) : props.captions.style.fontSize * props.frameHeight / 1080);
// The export strokes max(2px, 16% of the font) under the fill, with round joins.
const outline = computed(() => transparent(props.captions.style.outline) ? undefined : { WebkitTextStroke: `${Math.max(1, fontPx.value * .16)}px ${props.captions.style.outline}`, paintOrder: 'stroke fill', strokeLinejoin: 'round' as const });
const phraseStyle = computed(() => {
  const style = props.captions.style;
  return { fontSize: `${fontPx.value}px`, fontWeight: style.fontWeight, color: style.color, textTransform: style.uppercase ? 'uppercase' as const : undefined, ...outline.value, background: transparent(style.background) ? undefined : style.background };
});
function wordStyle(index: number, text: string) {
  const style = props.captions.style, active = index === state.value.active;
  // Pop lays each word in a slot 115% of its width, so the enlarged word never touches its neighbours.
  const slot = style.animation === 'pop' ? { padding: `0 ${(text.length * .042).toFixed(3)}em` } : undefined;
  if (style.animation === 'reveal') return index > state.value.active ? { visibility: 'hidden' as const } : undefined;
  if (!active || style.animation === 'none') return slot;
  if (style.animation === 'box') return { background: style.highlight, boxShadow: `0 0 0 .1em ${style.highlight}`, WebkitTextStroke: '0', borderRadius: '.18em' };
  if (style.animation === 'pop') return { ...slot, color: style.highlight, transform: 'scale(1.15)' };
  return { color: style.highlight };
}
</script>

<template>
  <div class="nle-caption-layer" aria-live="off">
    <p v-if="state.segment" :key="state.segment.id" class="nle-caption-phrase" :class="{ 'has-background': !transparent(captions.style.background) }" :style="phraseStyle" data-caption-phrase>
      <template v-for="(word, index) in state.segment.words" :key="index"><span class="nle-caption-word" :style="wordStyle(index, word.text)" :data-active="index === state.active">{{ word.text }}</span>{{ ' ' }}</template>
    </p>
  </div>
</template>
