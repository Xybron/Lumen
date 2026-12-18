<script setup lang="ts">
import { AudioLines, Captions, Clapperboard, ScrollText, Type } from 'lucide-vue-next';
import type { EditorPanel } from '@/lib/clip-editor';

defineProps<{ panel: EditorPanel | null }>();
const emit = defineEmits<{ toggle: [panel: EditorPanel] }>();
const TOOLS = [{ id: 'media', label: 'Media', icon: Clapperboard }, { id: 'transcript', label: 'Transcript', icon: ScrollText }, { id: 'text', label: 'Text', icon: Type }, { id: 'captions', label: 'Captions', icon: Captions }, { id: 'audio', label: 'Audio', icon: AudioLines }] as const;
</script>

<template>
  <nav class="nle-rail" aria-label="Editor tools">
    <button v-for="tool in TOOLS" :key="tool.id" type="button" :aria-pressed="panel === tool.id" :aria-label="tool.label" @click="emit('toggle', tool.id)"><component :is="tool.icon" :size="19" :stroke-width="1.5" /><span>{{ tool.label }}</span></button>
  </nav>
</template>
