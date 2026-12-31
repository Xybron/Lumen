<script setup lang="ts">
import { computed } from 'vue';
import CueRowState from './CueRowState.vue';
import { partName } from '../../../../shared/song-parts.js';

/** One part of a song in the operator's list: its place, its name if it says something, and its words. */
const props = defineProps<{ place: number; label: string; text: string; live: boolean; prepared: boolean }>();
const name = computed(() => partName(props.label));
</script>

<template>
  <button type="button" class="w-section-cue" :class="{ selected: prepared, 'is-live': live }" data-channel-prepare title="Tap to preview · Double-tap to send live">
    <i>{{ String(place).padStart(2, '0') }}</i>
    <span v-if="name" class="w-row-heading"><b>{{ name }}</b><CueRowState :live="live" :prepared="prepared" /></span>
    <p><CueRowState v-if="!name" :live="live" :prepared="prepared" />{{ text }}</p>
  </button>
</template>
