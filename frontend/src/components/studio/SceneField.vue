<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown, ImageOff, Radio } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import { FOLLOW_PROGRAM } from '../../../../shared/timers.js';
import SceneThumbnail from './SceneThumbnail.vue';

/** The chosen scene as a small picture with its name. Pressing it opens the window with all of them, which the parent has. */
const props = defineProps<{ label: string; value: string; follow?: boolean }>();
const studio = useStudioStore();
const program = computed(() => !!props.follow && props.value === FOLLOW_PROGRAM);
const scene = computed(() => program.value ? studio.state?.program : studio.state?.scenes.find(item => item.id === props.value));
const missing = computed(() => !!studio.state && !program.value && !scene.value);
const name = computed(() => program.value ? 'Follow Program' : scene.value?.name ?? (missing.value ? 'Missing scene' : 'Loading…'));
</script>

<template>
  <button type="button" class="scene-field" :class="{ 'is-missing': missing }" aria-haspopup="dialog" :aria-label="`${label}: ${name}`" :title="name">
    <span class="scene-field-picture" aria-hidden="true"><SceneThumbnail v-if="scene" :scene="scene" :sources="studio.state?.sources ?? []" /><Radio v-else-if="program" :size="14" /><ImageOff v-else-if="missing" :size="14" /></span>
    <span class="scene-field-name">{{ name }}</span><ChevronDown :size="13" />
  </button>
</template>

<style scoped>
.scene-field { display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; padding: 4px 9px 4px 4px; border: 1px solid var(--border-hair); border-radius: 7px; background: var(--surface-1); color: var(--text-primary); text-align: left; cursor: pointer; transition: border-color .12s ease; }
.scene-field:hover:not(:disabled) { border-color: var(--border-glow); }
.scene-field:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.scene-field:disabled { opacity: .5; cursor: default; }
.scene-field-picture { position: relative; display: grid; place-items: center; flex: none; width: 80px; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 4px; background: #0e1215; color: var(--text-subtle); }
.scene-field-picture::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--border-hair); }
.scene-field-name { display: -webkit-box; flex: 1; min-width: 0; overflow: hidden; overflow-wrap: anywhere; font-size: 12px; font-weight: 500; line-height: 1.4; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.scene-field.is-missing .scene-field-name { color: var(--status-pending); }
.scene-field > svg { flex: none; color: var(--text-muted); }
</style>
