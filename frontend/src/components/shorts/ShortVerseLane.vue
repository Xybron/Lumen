<script setup lang="ts">
import type { ClipTimelineItem } from '../../../../shared/clips';
import { cardReference, type PlacedQuote } from '@/lib/clip-scripture';

// Verse cards along the short, above its seek bar: a card added, or a dashed one where a verse is quoted, to add.
const props = defineProps<{ duration: number; cards: readonly ClipTimelineItem[]; pending: readonly PlacedQuote[]; selectedId: string | null; disabled: boolean }>();
const emit = defineEmits<{ pick: [card: ClipTimelineItem]; add: [quote: PlacedQuote] }>();
// A chip spans its verse's time, widened to show its reference, and stays inside the lane.
const span = (startMs: number, durationMs: number) => props.duration > 0
  ? { left: `min(${Math.min(100, startMs / props.duration * 100)}%, calc(100% - 9rem))`, minWidth: `${Math.min(100 - startMs / props.duration * 100, durationMs / props.duration * 100)}%` } : {};
</script>

<template>
  <div v-if="cards.length || pending.length" class="short-verse-lane" role="group" aria-label="Verse cards">
    <button v-for="card in cards" :key="card.id" type="button" class="is-added" :aria-pressed="selectedId === card.id" :style="span(card.startMs, card.durationMs)" @click="emit('pick', card)">{{ cardReference(card) }}</button>
    <button v-for="quote in pending" :key="quote.quote.id" type="button" class="is-ghost" :style="span(quote.startMs, Math.max(quote.endMs - quote.startMs, 4000))" :disabled="disabled"
      :aria-label="`Add ${quote.quote.reference}`" title="Add the verse quoted here" @click="emit('add', quote)">+ {{ quote.quote.reference }}</button>
  </div>
</template>
