<script setup lang="ts">
import { computed } from 'vue';
import { pinnedEditsLabel, type SceneScreen } from '@/lib/studio/pinned-edits';

// Above Preview, for a scene pinned to screens: where your edits show as you
// make them, and which screens keep a copy with edits waiting.
const props = defineProps<{ screens: SceneScreen[]; canOperate: boolean; pending: boolean }>();
const emit = defineEmits<{ update: [outputIds: string[]] }>();
const live = computed(() => props.screens.filter(screen => screen.follows && !screen.behind));
const waiting = computed(() => props.screens.filter(screen => screen.behind));
// A following screen only falls behind while production is unavailable;
// Update could not help it then.
const held = computed(() => waiting.value.filter(screen => !screen.follows));
const names = (list: SceneScreen[]) => list.length === 1 ? list[0].name : `${list.length} screens`;
const title = (list: SceneScreen[]) => list.map(screen => `${screen.name}: ${pinnedEditsLabel(screen)}`).join('\n');
</script>

<template>
  <span v-if="live.length" class="pinned-status is-current" :title="title(live)"><span class="pinned-status-dot" aria-hidden="true" /><span class="pinned-status-label">Live on {{ names(live) }}</span></span>
  <span v-if="waiting.length" class="pinned-status is-waiting" :title="title(waiting)"><span class="pinned-status-dot" aria-hidden="true" /><span class="pinned-status-label">{{ names(waiting) }}: edits waiting</span></span>
  <button v-if="canOperate && held.length" type="button" class="pinned-status-update" :disabled="pending" :aria-label="'Update ' + names(held) + ' with your edits'" :title="'Send your edits to ' + held.map(screen => screen.name).join(', ')" @click="emit('update', held.map(screen => screen.outputId))">Update</button>
</template>

<style scoped>
.pinned-status { display: inline-flex; align-items: center; gap: 6px; height: 20px; margin-left: 8px; padding: 0 7px; border: 1px solid var(--border-glow); border-radius: 5px; background: var(--surface-2); color: var(--text-primary); font-size: 10px; letter-spacing: 0; vertical-align: middle; }
.pinned-status.is-waiting { border-color: var(--status-pending-border); color: var(--status-pending); }
.pinned-status-dot { flex-shrink: 0; width: 6px; height: 6px; border-radius: 50%; background: var(--status-ready); }
.is-waiting > .pinned-status-dot { background: var(--status-pending); }
.pinned-status-update { height: 20px; margin-left: 6px; padding: 0 8px; border: 1px solid var(--border-hair); border-radius: 5px; background: var(--surface-3); color: var(--text-primary); font-size: 10px; font-weight: 500; vertical-align: middle; cursor: pointer; }
.pinned-status-update:hover:not(:disabled) { border-color: var(--border-glow); }
.pinned-status-update:disabled { opacity: .6; cursor: default; }
@media (max-width: 1050px) { .pinned-status { padding: 0 6px; }.pinned-status-label { display: none; } }
</style>
