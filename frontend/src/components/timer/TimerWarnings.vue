<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useCardPlace, useFront } from '@/composables/useCardPlace';
import { useTimerNames } from '@/composables/useTimerNames';
import { changeLine, changeWords, sentence, type ChangeWords } from '@/lib/timer-actions';
import { useTimers } from '@/lib/timer-client';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';
import { TIMER_WARNING_MS, timerAfter } from '../../../../shared/timers.js';
import TimerWarning from './TimerWarning.vue';

// What timers are about to switch, on every page and above whatever is in front, while there is time to cancel it.
/** How long a card stays after its time when the station does not say what became of it. */
const LATE_MS = 3000;
/** While Studio is loading, or for someone who may not see it, its names are not known. */
const UNNAMED: ChangeWords[] = [{ where: '', to: '', what: '', missing: 'The picture switches' }];
const timers = useTimers(), studio = useStudioStore(), content = useContentStore(), names = useTimerNames();
const loadNames = () => { void studio.ensureLoaded(); void content.ensureLoaded(); };
watch(() => timers.snapshot.value?.timers.some(timer => timerAfter(timer.config).acts), acts => { if (acts) loadNames(); }, { immediate: true });
const due = computed(() => (timers.snapshot.value?.timers ?? []).flatMap(timer => {
  const { next } = timer, left = next ? next.at - timers.now.value : Infinity;
  if (!next || left > TIMER_WARNING_MS || left < -LATE_MS) return [];
  return [{ key: `${timer.channelId}:${next.at}`, timer, seconds: Math.max(0, Math.ceil(left / 1000)), changes: names.value ? next.changes.map(change => changeWords(change, names.value!)) : UNNAMED }];
}));
const keys = computed(() => due.value.map(card => card.key).join());
// The station may not have answered before.
watch(keys, now => { if (now && !names.value) loadNames(); });
// New cards go under the ones that are there, so none moves away from under the pointer.
const order = ref<string[]>([]);
watch(keys, () => { const now = due.value.map(card => card.key); order.value = [...order.value.filter(key => now.includes(key)), ...now.filter(key => !order.value.includes(key))]; }, { immediate: true, flush: 'sync' });
const cards = computed(() => order.value.flatMap(key => due.value.find(card => card.key === key) ?? []));

const front = useFront(), { target } = front, pile = ref<HTMLElement>();
const { low, place } = useCardPlace(pile, { cards: keys, card: '.timer-warning', all: () => cards.value.length, front, first: true });

const spoken = ref('');
watch(keys, (_, before) => {
  const added = due.value.filter(card => !before?.split(',').includes(card.key));
  if (added.length) spoken.value = added.map(card => `In ${card.seconds} seconds: ${card.changes.map(change => sentence(changeLine(change))).join('. ')}. ${card.timer.name}.`).join(' ');
}, { immediate: true });
</script>

<template>
  <Teleport :to="target">
    <!-- A press here is not a press outside the dialog behind it. -->
    <section v-if="cards.length" ref="pile" class="timer-warnings" :class="{ low }" :style="{ [low ? 'bottom' : 'top']: `${place.at}px` }" aria-label="About to switch" @pointerdown.stop>
      <TimerWarning v-for="(card, index) in cards" :key="card.key" :timer="card.timer" :seconds="card.seconds" :changes="card.changes" :place="`${index} ${place.at}`" />
    </section>
  </Teleport>
  <!-- A live region is read even while a dialog hides the rest of the page, as long as it was there before. -->
  <Teleport to="body"><p class="sr-only" aria-live="assertive">{{ spoken }}</p></Teleport>
</template>

<style scoped>
.timer-warnings { position: fixed; z-index: 999999998; right: 20px; display: flex; flex-direction: column; gap: 8px; width: min(352px, calc(100vw - 24px)); pointer-events: none; }
.timer-warnings.low { flex-direction: column-reverse; }
@media (max-width: 600px) { .timer-warnings { right: 12px; } }
</style>
