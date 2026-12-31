<script setup lang="ts">
import { dockNumbersShown } from '@/composables/useDockShortcuts';

// While ⌥ (Alt) is held, each dock item shows the number that opens it.
defineProps<{ number?: number }>();
</script>

<template>
  <span v-if="number !== undefined && dockNumbersShown" class="dock-key" aria-hidden="true">{{ number }}</span>
</template>

<style>
/* On the top-left corner of the item's icon, clear of its label. It stays inside
   the item: the dock scrolls sideways and clips anything outside it. */
.dock-key { position: absolute; top: 2px; left: 2px; z-index: 1; display: grid; place-items: center; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 4px; background: var(--accent); color: var(--accent-foreground); font-size: 9.5px; font-weight: 650; line-height: 1; font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px var(--overlay-surface); pointer-events: none; animation: dock-key-in 120ms ease-out; }
@keyframes dock-key-in { from { opacity: 0; transform: scale(.75); } }
@media (prefers-reduced-motion: reduce) { .dock-key { animation: none; } }
</style>
