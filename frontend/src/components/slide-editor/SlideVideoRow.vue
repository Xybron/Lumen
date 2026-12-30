<script setup lang="ts">
import { computed } from 'vue';
import { Headphones, Volume2, VolumeX } from 'lucide-vue-next';
import { LOOP_HINT } from '@/lib/studio/program-videos';
import type { Background } from '@/types';

/** How the slide's video plays, and what Studio hears of it. */
const props = defineProps<{ background: Background; listening: boolean }>();
const emit = defineEmits<{ change: [patch: Partial<Background>]; listen: [on: boolean] }>();
const muted = computed(() => props.background.muted ?? false), volume = computed(() => props.background.volume ?? 1);
function toggleMute() {
  emit('change', { muted: !muted.value });
  if (!muted.value) emit('listen', false);
}
</script>

<template>
  <div class="inspector-prop"><span>Video</span>
    <div class="slide-look-line">
      <label class="slide-loop" :title="LOOP_HINT">Loop<input type="checkbox" role="switch" class="inspector-switch" aria-label="Loop video" :checked="background.loop ?? true" @change="emit('change', { loop: ($event.target as HTMLInputElement).checked })" /></label>
      <button type="button" class="slide-icon-button" :class="{ muted }" :aria-pressed="muted" aria-label="Mute slide" :title="`${muted ? 'Unmute' : 'Mute'} what Studio hears of this slide. The presentation’s own sound is switched on in Studio.`" @click="toggleMute"><VolumeX v-if="muted" :size="15" /><Volume2 v-else :size="15" /></button>
      <label class="slide-range"><input type="range" min="0" max="1" step="0.01" aria-label="Video volume" title="How loud Studio hears it" :disabled="muted" :value="volume" @input="emit('change', { volume: Number(($event.target as HTMLInputElement).value) })" /><output>{{ Math.round(volume * 100) }}%</output></label>
      <button type="button" class="slide-icon-button" :aria-pressed="listening && !muted" aria-label="Listen here" title="Listen on this computer only" :disabled="muted" @click="emit('listen', !listening)"><Headphones :size="15" /></button>
    </div>
  </div>
</template>
