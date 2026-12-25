<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { BookOpen, LayoutGrid, Music2, NotebookPen, Presentation, Volume2 } from 'lucide-vue-next';
import { useDesk } from '../state/desk';
import { words } from '../words';

/** Always in the same order. An area that isn't shared is left out, and one area alone needs no tabs. */
const { areas, panes, open } = useDesk();
const icons = { scenes: LayoutGrid, scripture: BookOpen, lyrics: Music2, notes: NotebookPen, slides: Presentation, audio: Volume2 };
const beside = computed(() => panes.value.length > 1), items = computed(() => areas.value.filter(area => !beside.value || area !== 'scenes'));
// With large text, or on a very low page, they don't all fit.
const bar = ref<HTMLElement>();
watch(() => panes.value.at(-1), () => void nextTick(() => bar.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })), { immediate: true });
</script>

<template>
  <nav v-if="items.length > 1" ref="bar" class="tabs">
    <button v-for="area in items" :key="area" type="button" :aria-current="area === panes.at(-1) ? 'page' : undefined" @click="open(area)"><component :is="icons[area]" :size="20" aria-hidden="true" /><span>{{ words.tab(area) }}</span></button>
  </nav>
</template>
