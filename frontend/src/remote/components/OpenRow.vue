<script setup lang="ts">
import { ArrowLeft, ChevronRight } from 'lucide-vue-next';
import type { Row } from '../state/lists';

/** Opens a song, a chapter or a search. Never changes what is live. */
defineProps<{ row: Extract<Row, { kind: 'open' }>; mark: string }>();
</script>

<template>
  <button type="button" class="open-row" :class="{ live: row.live }" :data-live="row.live || undefined">
    <ArrowLeft v-if="row.icon === 'before'" :size="18" aria-hidden="true" />
    <span class="open-words"><b dir="auto">{{ row.title }}</b><span v-if="row.text" dir="auto">{{ row.text }}</span></span>
    <em v-if="row.live">{{ mark }}</em>
    <ChevronRight v-if="row.icon === 'after'" :size="18" aria-hidden="true" />
  </button>
</template>
