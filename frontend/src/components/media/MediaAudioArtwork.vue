<script setup lang="ts">
import { Music2 } from 'lucide-vue-next';
</script>
<template>
  <span class="media-audio-visual" aria-hidden="true">
    <Music2 :size="20" :stroke-width="1.4" />
    <svg viewBox="0 0 160 44" fill="currentColor">
      <rect v-for="(height, i) in [6, 10, 18, 13, 26, 36, 24, 16, 30, 40, 22, 32, 18, 26, 36, 16, 12, 22, 14, 8, 4]" :key="i" :x="i * 7 + 8" :y="(44 - height) / 2" width="3" :height="height" rx="1.5" />
    </svg>
  </span>
</template>
<style scoped>
.media-audio-visual { display: grid; justify-items: center; gap: 8px; width: 100%; padding: 10px; color: #b6c4be; }
.media-audio-visual > svg:last-child { width: min(160px, 100%); height: 36px; opacity: .5; }
</style>
