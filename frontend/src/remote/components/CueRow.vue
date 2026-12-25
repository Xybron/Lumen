<script setup lang="ts">
import type { Row } from '../state/lists';

/** One thing that can go on screen. The picked one shows all of its words, to be read before it is sent.
 * What the slot has stays where it is while those words get longer. */
defineProps<{ row: Extract<Row, { kind: 'cue' }>; picked: boolean; slow: boolean; off: boolean; mark: string; note?: string }>();
const emit = defineEmits<{ down: []; cancel: []; tap: [event: MouseEvent] }>();
</script>

<template>
  <div class="cue" :class="{ live: row.live, picked, whole: row.whole, noted: picked && note }" :data-live="row.live || undefined" :data-picked="picked || undefined">
    <button type="button" class="cue-main" :aria-pressed="picked" :aria-disabled="off || undefined" @pointerdown="emit('down')" @pointercancel="emit('cancel')" @click="emit('tap', $event)">
      <span class="cue-head"><small v-if="row.number">{{ row.number }}</small><b dir="auto">{{ picked ? row.cue.title : row.cue.name }}</b><small v-if="row.tag" dir="auto">{{ row.tag }}</small><em v-if="row.live">{{ mark }}</em><i v-if="slow" class="ring" /></span>
      <span v-if="picked && note" class="cue-note">{{ note }}</span>
      <span v-if="row.cue.text && row.cue.text !== row.cue.name" class="cue-text" dir="auto">{{ row.cue.text }}</span>
    </button>
    <slot v-if="picked" />
  </div>
</template>
