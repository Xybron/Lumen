<script setup lang="ts">
import { Hand, Pause } from 'lucide-vue-next';
import type { DockRun } from '@/lib/dock-workflow';

/** The running workflow in one small line, like the time of a timer. */
defineProps<{ running: DockRun }>();
</script>

<template>
  <small class="dock-run" :class="{ 'is-warning': running.warning }"><i v-if="running.sign === 'dot'" /><component :is="running.sign === 'hand' ? Hand : Pause" v-else :size="11" :stroke-width="2.2" />{{ running.text }}</small>
</template>

<style scoped>
.dock-run { display: flex; align-items: center; gap: 4px; color: var(--text-primary); font-size: 10px; font-weight: 400; line-height: 1.2; white-space: nowrap; font-variant-numeric: tabular-nums; }
.dock-run > i { flex: none; width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
.dock-run > svg { flex: none; color: var(--accent); }
.dock-run.is-warning > i { background: var(--status-pending); }
.dock-run.is-warning > svg { color: var(--status-pending); }
</style>
