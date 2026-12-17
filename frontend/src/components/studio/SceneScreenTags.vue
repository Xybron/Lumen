<script setup lang="ts">
import { computed } from 'vue';
import { Monitor } from 'lucide-vue-next';
import { pinnedEditsLabel, type SceneScreen } from '@/lib/studio/pinned-edits';

// On a scene card: each screen pinned to the scene, in the thumbnail's free
// bottom-right corner. Green while it updates as you edit, amber when edits
// are waiting. Inline, for the compact list, a monitor icon and their names
// that shrink to the icon, like the Send to Program link badge.
const props = defineProps<{ screens: SceneScreen[]; inline?: boolean }>();
const tone = (screens: SceneScreen[]) => ({ 'is-waiting': screens.some(screen => screen.behind), 'is-current': screens.every(screen => screen.follows && !screen.behind) });
const title = (screen: SceneScreen) => `${screen.name}: ${pinnedEditsLabel(screen)}`;
const summary = computed(() => props.screens.map(title).join('\n'));
</script>

<template>
  <span v-if="inline" class="scene-screens-inline" :class="tone(screens)" :title="summary">
    <Monitor :size="10" aria-hidden="true" /><span>{{ screens.map(screen => screen.name).join(', ') }}</span>
  </span>
  <span v-else class="scene-screen-tags">
    <span v-for="screen in screens" :key="screen.outputId" class="scene-screen-tag" :class="tone([screen])" :title="title(screen)"><i aria-hidden="true" /><span>{{ screen.name }}</span></span>
  </span>
</template>

<style scoped>
.scene-screen-tags { position: absolute; right: 5px; bottom: 5px; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; max-width: calc(100% - 40px); }
.scene-screen-tag { display: flex; align-items: center; gap: 3px; max-width: 100%; padding: 3px 4px; border: 1px solid rgba(255, 255, 255, .2); border-radius: 3px; background: rgba(17, 18, 20, .92); color: #e4e5e8; font-size: 6px; letter-spacing: .7px; text-transform: uppercase; }
.scene-screen-tag > span, .scene-screens-inline > span { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.scene-screen-tag.is-waiting { border-color: var(--status-pending-border); }
i { flex-shrink: 0; display: inline-block; width: 3px; height: 3px; border-radius: 50%; background: var(--text-muted); }
.is-current > i { background: var(--status-ready); }
.is-waiting > i { background: var(--status-pending); }
.scene-screens-inline { display: none; align-items: center; gap: 4px; min-width: 0; max-width: 100%; margin-left: 7px; color: var(--text-muted); }
.scene-screens-inline svg { flex: 0 0 auto; }
.scene-screens-inline.is-current svg { color: var(--status-ready); }
.scene-screens-inline.is-waiting svg { color: var(--status-pending); }
:global(.scene-list.is-compact .scene-screen-tags) { display: none; }
:global(.scene-list.is-compact .scene-screens-inline) { display: inline-flex; }
</style>
