<script setup lang="ts">
import { computed } from 'vue';
import { hasStructuredPresentation, textAreas } from '@/lib/presentation-slide';
import type { SlideTextTarget } from '@/lib/slide-text';
import type { Item } from '@/types';

/** Lets a click on a text in the preview choose it, as in any design tool. The panel's own buttons
 * do the same, so this stays out of the way of a keyboard or a screen reader. */
const props = defineProps<{ item: Item; prayerLabel?: string; target: SlideTextTarget }>();
const emit = defineEmits<{ choose: [target: SlideTextTarget] }>();
const areas = computed(() => hasStructuredPresentation(props.item) ? textAreas(props.item, props.prayerLabel) : []);
</script>

<template>
  <div v-if="areas.length > 1" class="slide-text-areas" aria-hidden="true" @click.self="emit('choose', 'all')">
    <button v-for="area in areas" :key="area.role" type="button" tabindex="-1" data-selection-swatch :class="{ 'is-chosen': target === area.role }" :style="{ left: `${area.left}%`, top: `${area.top}%`, width: `${area.width}%`, height: `${area.height}%` }" @click="emit('choose', area.role)" />
  </div>
</template>

<style scoped>
.slide-text-areas { position: absolute; inset: 0; }
button { position: absolute; padding: 0; border-radius: 3px; background: none; cursor: pointer; outline: 1px solid transparent; outline-offset: 3px; transition: outline-color .12s ease; }
button:hover { outline-color: #ffffff70; }
button.is-chosen { outline-color: var(--accent); }
</style>
