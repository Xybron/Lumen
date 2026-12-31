<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useEventListener } from '@vueuse/core';
import { Clapperboard, Images, Keyboard, Music2, NotebookPen, PanelBottom, Presentation, Scissors, Search, Smartphone, Timer, Workflow, X } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import SceneShortcutsDialog from '@/components/studio/SceneShortcutsDialog.vue';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { useStudioStore } from '@/stores/studio';
import { useMultiview } from '@/composables/useMultiview';
import { useDockItems } from '@/composables/useDockShortcuts';
import { useSceneShortcutPreferences } from '@/composables/useSceneShortcuts';
import { keyboardShortcutsOpen as open, keyboardShortcutsSection } from '@/composables/useKeyboardShortcuts';
import { matchesShortcut, shortcutSectionFor, shortcutSections, type ShortcutGroup, type ShortcutRow, type ShortcutSectionId } from '@/lib/keyboard-shortcuts';
import { editableKeyboardTarget, hasKeyboardPopup } from '@/lib/keyboard-scope';
import { sceneShortcutCombo } from '@/lib/studio/scene-shortcuts';
import { keys } from '@/lib/platform-keys';

const route = useRoute(), router = useRouter(), content = useContentStore(), engines = useEnginesStore(), identity = useIdentityStore(), studio = useStudioStore();
const multiview = useMultiview(), dock = useDockItems(), scenes = useSceneShortcutPreferences();
const icons = { dock: PanelBottom, presentation: Presentation, worship: Music2, notes: NotebookPen, timer: Timer, studio: Clapperboard, workflows: Workflow, clips: Scissors, shorts: Smartphone, library: Images };
const section = ref<ShortcutSectionId>('dock'), query = ref(''), search = ref<HTMLInputElement | null>(null), sceneShortcutsOpen = ref(false);
const canChangeScenes = computed(() => identity.can('*', 'author'));
const here = computed(() => shortcutSectionFor(String(route.name), content.channels.find(channel => channel.id === engines.focusedChannelId)?.kind, multiview.open.value));
const dockLabels: Partial<Record<string, string>> = { multiview: 'Multiview, open or close', recordings: 'Recordings & Clips, in a new window' };

function live(group: ShortcutGroup): ShortcutRow[] {
  if (group.dock) return [...dock.value.map(item => ({ label: dockLabels[item.id] ?? item.label, keys: [`alt+${item.number}`] })), { label: 'Hold to see the numbers on the dock', keys: ['alt'] }];
  if (!group.scenes) return group.rows;
  return scenes.bindings.value.flatMap(binding => {
    const scene = studio.state?.scenes.find(item => item.id === binding.sceneId);
    return scene ? [{ label: scene.name, detail: binding.transition === 'fade' ? `Fade ${binding.durationMs} ms` : 'Cut', keys: [sceneShortcutCombo(binding)] }] : [];
  });
}
const sections = computed(() => shortcutSections().map(item => ({ ...item, groups: item.groups.map(group => ({ ...group, rows: live(group) })) })));
const results = computed(() => sections.value.map(item => ({ key: item.id, title: item.label, rows: item.groups.flatMap(group => group.rows).filter(row => matchesShortcut(query.value, item, row)) }))
  .filter(group => group.rows.length));
const count = computed(() => results.value.reduce((sum, group) => sum + group.rows.length, 0));
const shown = computed(() => query.value.trim() ? results.value : (sections.value.find(item => item.id === section.value)?.groups ?? []).map(group => ({ ...group, key: group.title })));
const heading = computed(() => !query.value.trim() ? sections.value.find(item => item.id === section.value)?.label : `${count.value} shortcut${count.value === 1 ? '' : 's'} for “${query.value.trim()}”`);
const footer = [{ key: '?', label: 'This list' }, { key: `${keys('alt+1')}–9`, label: 'Dock' }, { key: 'F', label: 'Full screen' }, { key: keys('mod+,'), label: 'Settings' }];

watch(open, value => { if (value) { section.value = keyboardShortcutsSection.value ?? here.value; query.value = ''; } });
function choose(id: ShortcutSectionId) { query.value = ''; section.value = id; }
function focusSearch(event: Event) {
  if (window.matchMedia('(pointer: coarse)').matches) return;
  event.preventDefault();
  search.value?.focus();
}
function changeSceneShortcuts() { open.value = false; sceneShortcutsOpen.value = true; }
const isOff = (row: ShortcutRow) => !!row.setting && !content.content.settings[row.setting];
function openSetting() { open.value = false; void router.push({ path: '/settings', query: { section: 'data' } }); }
// ? opens the list on any page, unless you are typing or a menu or dialog is open.
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.isComposing || event.defaultPrevented) return;
  if (event.target instanceof Element && event.target.closest(editableKeyboardTarget)) return;
  if (open.value) { event.preventDefault(); open.value = false; return; }
  if (hasKeyboardPopup()) return;
  event.preventDefault();
  keyboardShortcutsSection.value = null;
  open.value = true;
}, { capture: true });
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="keyboard-shortcuts-dialog" layout="structured" data-testid="keyboard-shortcuts" @open-auto-focus="focusSearch">
      <DialogHeader class="dialog-heading"><span class="dialog-heading-icon" aria-hidden="true"><Keyboard /></span><div class="dialog-heading-copy"><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>Press ? on any page to open this list. Keys pause while you type or while a menu is open.</DialogDescription></div></DialogHeader>
      <div class="shortcuts-search" data-field-group><Search :size="15" aria-hidden="true" /><input ref="search" v-model="query" type="search" aria-label="Find a shortcut" placeholder="Find a shortcut, like blank or program" /><button v-if="query" type="button" aria-label="Clear search" @click="query = ''; search?.focus()"><X :size="13" /></button></div>
      <div class="shortcuts-layout">
        <nav class="shortcuts-rail" aria-label="Pages">
          <button v-for="item in sections" :key="item.id" type="button" class="shortcuts-rail-item" :aria-current="!query.trim() && item.id === section ? 'true' : undefined" @click="choose(item.id)">
            <span class="shortcuts-rail-icon" aria-hidden="true"><component :is="icons[item.id]" :size="15" /></span><span class="shortcuts-rail-text">{{ item.label }}<small v-if="item.id === here">This page</small></span>
          </button>
        </nav>
        <section class="shortcuts-content" :aria-label="heading">
          <h3 class="shortcuts-heading">{{ heading }}</h3><p class="sr-only" role="status">{{ query.trim() ? heading : '' }}</p>
          <p v-if="query.trim() && !count" class="shortcuts-empty">Nothing matches. Try a word like blank, program or search.</p>
          <div v-for="group in shown" :key="group.key" class="shortcuts-group">
            <h4>{{ group.title }}<small v-if="'note' in group && group.note">{{ group.note }}</small></h4>
            <div v-for="item in group.rows" :key="item.label + item.keys.join()" class="shortcuts-row">
              <span class="shortcuts-label">{{ item.label }}<small v-if="item.detail">{{ item.detail }}</small><small v-if="isOff(item)">Off<template v-if="canChangeScenes"> · <button type="button" class="shortcuts-setting" @click="openSetting">Turn on in Settings</button></template></small></span>
              <span class="shortcuts-keys"><template v-for="(combo, index) in item.keys" :key="combo"><span v-if="index && item.join" class="shortcuts-join">{{ item.join }}</span><kbd>{{ keys(combo) }}</kbd></template></span>
            </div>
            <template v-if="'scenes' in group && group.scenes">
              <p v-if="!group.rows.length" class="shortcuts-none">No scene shortcuts yet. Give a scene its own keys to take it to Program from anywhere.</p>
              <button v-if="canChangeScenes" type="button" class="shortcuts-change" @click="changeSceneShortcuts"><Keyboard :size="14" />Change scene shortcuts</button>
            </template>
          </div>
        </section>
      </div>
      <footer class="shortcuts-footer"><span class="shortcuts-footer-label">Every page</span><span v-for="item in footer" :key="item.label"><kbd>{{ item.key }}</kbd>{{ item.label }}</span></footer>
    </DialogContent>
  </Dialog>
  <SceneShortcutsDialog v-model:open="sceneShortcutsOpen" />
</template>

<style scoped>
:global(.workspace-dialog-panel.keyboard-shortcuts-dialog) { width: min(860px, calc(100vw - 24px)); max-width: calc(100vw - 24px); height: min(680px, var(--workspace-dialog-available-height, 90dvh)); }
.shortcuts-search { display: flex; align-items: center; gap: 9px; flex-shrink: 0; margin: 0 24px 14px; padding: 0 10px 0 12px; height: 38px; border: 1px solid var(--border-hair); border-radius: 9px; background: var(--surface-1, #ffffff05); color: var(--text-muted); }
.shortcuts-search:focus-within { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.shortcuts-search input { flex: 1; min-width: 0; height: 100%; background: transparent; border: 0; outline: none; color: var(--text-primary); font-size: 13px; }
.shortcuts-search input::-webkit-search-cancel-button { display: none; }
.shortcuts-search button { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 6px; color: var(--text-muted); }
.shortcuts-search button:hover { background: var(--bg-hover); color: var(--text-primary); }
.shortcuts-layout { display: grid; grid-template-columns: 208px minmax(0, 1fr); flex: 1 1 auto; min-height: 0; border-top: 1px solid var(--border-hair); }
.shortcuts-rail { display: flex; flex-direction: column; gap: 2px; padding: 12px; overflow-y: auto; border-right: 1px solid var(--border-hair); }
.shortcuts-rail-item { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 7px 8px; border: 1px solid transparent; border-radius: 10px; text-align: left; color: var(--text-muted); font-size: 12px; line-height: 1.3; }
.shortcuts-rail-item:hover { background: var(--bg-hover); color: var(--text-primary); }
.shortcuts-rail-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.shortcuts-rail-item[aria-current="true"] { background: var(--surface-3); border-color: var(--border-hair); color: var(--text-primary); }
.shortcuts-rail-icon { display: grid; place-items: center; flex: none; width: 26px; height: 26px; border-radius: 7px; background: var(--surface-2); }
.shortcuts-rail-item[aria-current="true"] .shortcuts-rail-icon { background: var(--accent-soft); color: var(--accent); }
.shortcuts-rail-text { display: flex; flex-direction: column; min-width: 0; }
.shortcuts-rail-text small { margin-top: 1px; color: var(--accent); font-size: 10px; }
.shortcuts-content { min-width: 0; padding: 18px 24px 24px; overflow-y: auto; overscroll-behavior: contain; }
.shortcuts-heading { margin: 0 0 4px; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
.shortcuts-group { margin-top: 18px; }
.shortcuts-group h4 { display: flex; flex-direction: column; gap: 2px; margin: 0 0 4px; color: var(--text-subtle); font-size: 10px; font-weight: 500; letter-spacing: .08em; text-transform: uppercase; }
.shortcuts-group h4 small { color: var(--text-muted); font-size: 11px; letter-spacing: 0; text-transform: none; }
.shortcuts-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 38px; padding: 6px 0; border-bottom: 1px solid var(--border-hair); font-size: 12.5px; }
.shortcuts-row:last-of-type { border-bottom: 0; }
.shortcuts-label { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; min-width: 0; }
.shortcuts-label small { color: var(--text-muted); font-size: 11px; }
.shortcuts-setting { color: var(--text-primary); text-decoration: underline; text-decoration-color: var(--border-glow); text-underline-offset: 3px; }
.shortcuts-setting:hover { text-decoration-color: currentColor; }
.shortcuts-keys { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 5px; flex-shrink: 0; color: var(--text-muted); font-size: 11px; }
.keyboard-shortcuts-dialog kbd { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; height: 22px; min-width: 22px; padding: 0 6px; border: 1px solid rgba(255,255,255,.1); border-radius: 6px; background: rgba(255,255,255,.06); color: var(--text-primary); font-family: inherit; font-size: 11px; font-weight: 500; line-height: 1; white-space: nowrap; font-variant-numeric: tabular-nums; }
.shortcuts-empty, .shortcuts-none { margin: 10px 0 0; color: var(--text-muted); font-size: 12px; line-height: 1.55; }
.shortcuts-change { display: inline-flex; align-items: center; gap: 7px; margin-top: 10px; min-height: 32px; padding: 0 11px; border: 1px solid var(--border-hair); border-radius: 8px; color: var(--text-primary); font-size: 12px; }
.shortcuts-change:hover { background: var(--bg-hover); }
.shortcuts-change:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.shortcuts-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; flex-shrink: 0; padding: 12px 24px; border-top: 1px solid var(--border-hair); color: var(--text-muted); font-size: 12px; }
.shortcuts-footer > span { display: inline-flex; align-items: center; gap: 7px; }
.shortcuts-footer-label { color: var(--text-subtle); font-size: 10px; letter-spacing: .08em; text-transform: uppercase; }
@media (max-width: 640px) {
  .shortcuts-search { margin: 0 18px 12px; }
  .shortcuts-layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  .shortcuts-rail { flex-direction: row; padding: 8px 12px; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--border-hair); }
  .shortcuts-rail-item { flex: none; min-height: 36px; }
  .shortcuts-rail-text small { display: none; }
  .shortcuts-content { padding: 14px 18px 18px; }
  .shortcuts-footer { padding: 10px 18px; }
}
</style>
