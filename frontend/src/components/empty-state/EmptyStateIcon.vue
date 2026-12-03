<script setup lang="ts">
import { AudioLines, BookOpen, Cpu, Film, FolderOpen, Images, Layers, Monitor, Music2, NotebookPen, Presentation, Scissors, Search, SlidersHorizontal, Timer, UsersRound } from 'lucide-vue-next';

const icons = { media: Images, notes: NotebookPen, presentation: Presentation, scripture: BookOpen, lyrics: Music2, timer: Timer, studio: Layers, recordings: Film, clips: Scissors, audio: AudioLines, agents: Cpu, team: UsersRound, search: Search, library: FolderOpen, presets: SlidersHorizontal, output: Monitor };
withDefaults(defineProps<{ subject?: keyof typeof icons; size?: number }>(), { subject: 'library', size: 24 });
</script>

<template>
  <component :is="icons[subject]" class="lumen-empty-icon" :size="size" :stroke-width="1.5" aria-hidden="true" focusable="false" />
</template>

<style scoped>
.lumen-empty-icon { display:block; flex-shrink:0; margin-inline:auto; color:var(--text-subtle, var(--text-muted)); pointer-events:none; }
</style>
