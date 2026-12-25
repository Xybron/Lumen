<script setup lang="ts">
import { computed } from 'vue';
import { useDesk } from '../state/desk';
import { createPress } from '../state/press';
import { words } from '../words';

// Every button that changes something live. It runs when the finger lifts inside it, and only if it
// still means what it meant when the finger came down: `aim` names that. While its group waits for
// an answer or rests, a press does nothing, and only the pressed button shows it.
const props = defineProps<{ group: string; button: string; aim: string; label: string; off?: boolean; main?: boolean }>();
const emit = defineEmits<{ go: [] }>();
const { locks } = useDesk(), press = createPress(() => `${props.off} ${props.aim}`);
const slow = computed(() => { const waiting = locks.waiting(props.group); return waiting?.button === props.button && waiting.slow; });
function click(event: MouseEvent) { if (press.counts('', event) && !props.off) emit('go'); }
</script>

<template>
  <button type="button" class="btn live-btn" :class="{ main, slow }" :aria-label="label" :aria-disabled="off || undefined" :aria-busy="slow || undefined" @pointerdown="press.down('')" @pointercancel="press.cancel" @click="click">
    <span class="btn-words"><slot /></span>
    <span v-if="slow" class="btn-wait"><i class="ring" /><b>{{ words.sending }}</b></span>
  </button>
</template>
