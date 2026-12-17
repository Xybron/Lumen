<script setup lang="ts">
import { computed, useId } from 'vue';
import { RotateCcw } from 'lucide-vue-next';
import { pinnedEdits } from '@/lib/studio/pinned-edits';
import type { StudioOutput, StudioScene } from '../../../../shared/production';

// In a pinned screen's settings: whether it updates as you edit its scene, or
// keeps a copy until Update scene.
const props = defineProps<{ output: StudioOutput; scenes: StudioScene[]; name: string; pending: boolean; canOperate: boolean }>();
const emit = defineEmits<{ hold: [held: boolean]; refresh: [] }>();
const captionId = useId();
const edits = computed(() => pinnedEdits(props.output, props.scenes, props.pending));
</script>

<template>
  <div v-if="edits" class="pinned-edits">
    <button type="button" class="pinned-edits-switch" role="switch" :aria-checked="edits.follows" :aria-label="'Update ' + name + ' as you edit'" :aria-describedby="captionId" :disabled="!canOperate || pending" @click="emit('hold', !output.holdEdits)">
      <span class="pinned-edits-track" aria-hidden="true"><span /></span>
      <span class="pinned-edits-copy"><b>Update as you edit</b><small :id="captionId">{{ edits.follows ? 'Changes you make to this scene in Studio show here straight away.' : 'Off: this screen keeps a copy until you press Update scene.' }}</small></span>
    </button>
    <div class="pinned-edits-status">
      <span class="pinned-edits-state" :class="{ 'is-current': edits.follows && !edits.behind, 'is-waiting': edits.behind }" role="status"><span v-if="edits.follows || edits.behind" aria-hidden="true" />{{ edits.behind ? 'Edits waiting' : 'Up to date' }}</span>
      <button v-if="!edits.follows" class="s-button" :disabled="!canOperate || pending" :aria-label="'Update ' + name + ' with your edits'" @click="emit('refresh')"><RotateCcw :size="13" />Update scene</button>
    </div>
  </div>
</template>

<style scoped>
.pinned-edits { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding: 10px 14px; border: 1px solid var(--border-hair); border-radius: 10px; }
.pinned-edits-switch { flex: 1 1 280px; display: flex; align-items: center; gap: 12px; min-width: 0; min-height: 44px; padding: 0; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.pinned-edits-switch:disabled { cursor: default; opacity: .6; }
.pinned-edits-switch:focus-visible { outline: none; }
.pinned-edits-switch:focus-visible .pinned-edits-track { box-shadow: 0 0 0 2px var(--bg-base), 0 0 0 4px var(--accent); }
.pinned-edits-track { flex-shrink: 0; width: 34px; height: 20px; padding: 2px; background: var(--surface-3); border: 1px solid var(--border-hair); border-radius: 12px; }
.pinned-edits-track > span { display: block; width: 14px; height: 14px; border-radius: 50%; background: var(--text-muted); transition: transform .15s; }
.pinned-edits-switch[aria-checked=true] .pinned-edits-track { background: var(--accent); border-color: var(--accent); }
.pinned-edits-switch[aria-checked=true] .pinned-edits-track > span { background: var(--bg-base); transform: translateX(14px); }
.pinned-edits-copy { display: grid; gap: 3px; min-width: 0; }
.pinned-edits-copy b { font-size: 12px; font-weight: 500; }
.pinned-edits-copy small { font-size: 11px; line-height: 1.5; color: var(--text-muted); }
.pinned-edits-status { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.pinned-edits-state { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-muted); white-space: nowrap; }
.pinned-edits-state > span { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.pinned-edits-state.is-current { color: var(--status-ready); }
.pinned-edits-state.is-waiting { color: var(--status-pending); }
@media (pointer: coarse) { .pinned-edits-track { width: 40px; height: 26px; padding: 5px; } }
@media (prefers-reduced-motion: reduce) { .pinned-edits-track > span { transition: none; } }
</style>
