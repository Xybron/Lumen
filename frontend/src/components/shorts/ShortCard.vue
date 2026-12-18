<script setup lang="ts">
import { computed, ref } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { Check, Play, Scissors } from 'lucide-vue-next';
import type { ClipDraftInput, ClipShortCandidate } from '../../../../shared/clips';
import ShortFrame from './ShortFrame.vue';
import { SHORT_KIND_LABEL } from '@/lib/clip-shorts';
import { timelineDuration } from '@/lib/clip-timeline';
import { mediaDuration } from '@/lib/media-library';

const props = defineProps<{ candidate: ClipShortCandidate; short: ClipDraftInput; recordingId: string; selected: boolean; trimmed: boolean; to: RouteLocationRaw }>();
const emit = defineEmits<{ toggle: [] }>();
const playing = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
// A short pause before playing keeps a passing pointer from starting every card.
function hover(on: boolean) { clearTimeout(timer); if (on) timer = setTimeout(() => { playing.value = true; }, 180); else playing.value = false; }
const title = computed(() => props.short.short?.title ?? props.candidate.title);
const duration = computed(() => mediaDuration(props.short.timeline ? timelineDuration(props.short.timeline) : 0));
</script>

<template>
  <article class="short-card" :class="{ selected }">
    <RouterLink class="short-thumb" :to="to" :aria-label="`Edit ${title}`" @mouseenter="hover(true)" @mouseleave="hover(false)" @focus="hover(true)" @blur="hover(false)">
      <ShortFrame v-if="short.timeline" :recording-id="recordingId" :timeline="short.timeline" :playing="playing">
        <span v-if="!playing" class="short-play" aria-hidden="true"><Play :size="16" fill="currentColor" /></span>
      </ShortFrame>
    </RouterLink>
    <button class="short-check" type="button" :aria-pressed="selected" :aria-label="`Select ${title}`" @click="emit('toggle')"><Check v-if="selected" :size="14" :stroke-width="2.4" /></button>
    <div class="short-meta">
      <strong :title="title">{{ title }}</strong>
      <span class="short-facts">
        <span class="short-kind">{{ SHORT_KIND_LABEL[candidate.kind] }}</span>
        <Scissors v-if="trimmed" class="short-trimmed" :size="13" aria-label="Ends early, at the end of a sentence" role="img"><title>Ends early, at the end of a sentence</title></Scissors>
        <span>{{ duration }}</span><span class="short-at">at {{ mediaDuration(candidate.ranges[0]?.startMs ?? 0) }}</span>
        <span class="short-score" :title="`Strength of the moment: hook, clarity and length`" :aria-label="`Score ${candidate.score} of 100`">{{ candidate.score }}</span>
      </span>
    </div>
  </article>
</template>
