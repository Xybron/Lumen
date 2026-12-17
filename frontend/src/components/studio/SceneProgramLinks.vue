<script setup lang="ts">
import { computed } from 'vue';
import { Link2 } from 'lucide-vue-next';
import type { SceneProgramLink } from '@/lib/studio/channel-program';

// On a scene card: the channels whose Send to Program sends this scene. Lime
// when an operator linked it; muted when Lumen picked it automatically.
const props = defineProps<{ links: SceneProgramLink[] }>();
const linked = computed(() => props.links.some(link => link.linked));
const title = computed(() => {
  const list = (items: SceneProgramLink[]) => items.map(link => link.name).join(', ');
  const fixed = props.links.filter(link => link.linked), auto = props.links.filter(link => !link.linked);
  return [fixed.length ? `Send to Program on ${list(fixed)} sends this scene.` : '',
    auto.length ? `Picked automatically for ${list(auto)}: the channel is largest here.` : ''].filter(Boolean).join(' ');
});
</script>

<template>
  <span class="scene-program-links" :class="{ 'is-linked': linked }" :title="title">
    <Link2 :size="10" aria-hidden="true" /><span>{{ links.map(link => link.name).join(', ') }}</span>
  </span>
</template>

<style scoped>
.scene-program-links { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; min-width: 0; margin-left: 7px; vertical-align: bottom; color: var(--text-muted); }
.scene-program-links > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.scene-program-links svg { flex: 0 0 auto; }
.scene-program-links.is-linked svg { color: var(--accent); }
</style>
