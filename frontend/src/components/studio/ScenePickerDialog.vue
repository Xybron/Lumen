<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useEventListener } from '@vueuse/core';
import { Check, Layers, Radio, Search, X } from 'lucide-vue-next';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useWorkflowShows } from '@/composables/useWorkflowShows';
import { useStudioStore } from '@/stores/studio';
import type { Item } from '@/types';
import type { StudioScene, StudioSource } from '../../../../shared/production';
import { FOLLOW_PROGRAM } from '../../../../shared/timers.js';
import SceneThumbnail from './SceneThumbnail.vue';

/** Every scene as a picture, to find one by its look or by its name. One click chooses it and closes the window. */
const open = defineModel<boolean>('open', { default: false });
/** `follow` also offers Follow Program, for what belongs to a screen other than Program. `slides` also offers every slide, whose value is “channel/slide”. */
const props = defineProps<{ value?: string; description: string; follow?: boolean; slides?: boolean }>();
/** `closed`: before the keyboard goes back to where it was. It can be sent elsewhere, as the event says. */
const emit = defineEmits<{ choose: [sceneId: string]; slide: [channelId: string, itemId: string]; closed: [event: Event] }>();
interface Choice { id: string; name: string; text: string; scene: StudioScene | null; sources?: StudioSource[]; items?: Record<string, Item> }
const studio = useStudioStore(), { decks, slidePicture } = useWorkflowShows();
const query = ref(''), kind = ref<'scene' | 'slide'>('scene'), search = ref<HTMLInputElement | null>(null), body = ref<HTMLElement | null>(null);
const all = computed<Record<'scene' | 'slide', { name: string; choices: Choice[] }[]>>(() => ({
  scene: [{ name: '', choices: [
    ...(props.follow ? [{ id: FOLLOW_PROGRAM, name: 'Follow Program', text: 'Follow Program', scene: studio.state?.program ?? null }] : []),
    ...(studio.state?.scenes ?? []).map(scene => ({ id: scene.id, name: scene.name, text: scene.name, scene })),
  ] }],
  slide: !props.slides ? [] : decks.value.map(({ channel, slides }) => ({ name: channel.name,
    choices: slides.map(({ item, name }) => ({ id: `${channel.id}/${item.id}`, name, text: [name, channel.name, item.body].join(' '), ...slidePicture(channel, item) })) })),
}));
const found = computed(() => {
  const words = query.value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const fits = ({ text }: Choice) => { const all = text.toLocaleLowerCase(); return words.every(word => all.includes(word)); };
  const only = (groups: typeof all.value.scene) => groups.map(group => ({ ...group, choices: group.choices.filter(fits) })).filter(({ choices }) => choices.length);
  return { scene: only(all.value.scene), slide: only(all.value.slide) };
});
const count = (groups: typeof all.value.scene) => groups.reduce((sum, { choices }) => sum + choices.length, 0);
const shown = computed(() => found.value[kind.value]), total = computed(() => count(shown.value)), first = computed(() => query.value.trim() ? shown.value[0]?.choices[0] : undefined);
function choose(id: string) {
  if (kind.value === 'scene') emit('choose', id); else { const [channelId, itemId] = id.split('/') as [string, string]; emit('slide', channelId, itemId); }
  open.value = false;
}

const tiles = () => [...body.value?.querySelectorAll<HTMLElement>('.scene-tile') ?? []];
const current = () => tiles().find(tile => tile.matches('[aria-pressed="true"]'));
watch([query, kind], () => body.value?.scrollTo({ top: 0 }));
watch(open, value => { if (!value) return; query.value = ''; if (props.value || !props.slides) kind.value = props.slides && props.value?.includes('/') ? 'slide' : 'scene'; });
function opened(event: Event) {
  event.preventDefault();
  // On a touch screen the keyboard would cover the pictures. It comes when the field is touched.
  (window.matchMedia('(pointer: coarse)').matches ? body.value : search.value)?.focus({ preventScroll: true });
  // Only the pictures scroll. In a low window scrollIntoView would take the title and the close button out of view.
  const tile = current();
  if (tile && body.value) body.value.scrollTop = tile.offsetTop - (body.value.clientHeight - tile.offsetHeight) / 2;
}
function searchKeys(event: KeyboardEvent) {
  if (event.isComposing) return;
  const to = event.key === 'ArrowDown' ? current() ?? tiles()[0] : undefined, match = event.key === 'Enter' ? first.value : undefined;
  if (!to && !match) return;
  event.preventDefault();
  if (match) choose(match.id); else to!.focus();
}
/** The picture above or below this one, in the next row that has any. */
function beside(tile: HTMLElement, down: boolean) {
  const others = tiles().filter(({ offsetTop }) => down ? offsetTop > tile.offsetTop : offsetTop < tile.offsetTop), tops = others.map(({ offsetTop }) => offsetTop);
  const row = down ? Math.min(...tops) : Math.max(...tops), off = ({ offsetLeft }: HTMLElement) => Math.abs(offsetLeft - tile.offsetLeft);
  return others.filter(({ offsetTop }) => offsetTop === row).sort((a, b) => off(a) - off(b))[0];
}
function tileKeys(event: KeyboardEvent) {
  const all = tiles(), at = all.indexOf(event.target as HTMLElement), last = all.at(-1);
  if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const to = { ArrowRight: () => all[at + 1] ?? last, ArrowLeft: () => all[at - 1], ArrowDown: () => beside(all[at]!, true) ?? last, ArrowUp: () => beside(all[at]!, false), Home: () => all[0], End: () => last }[event.key];
  // A letter goes on with the search, and above the first row is the search.
  if (!to) { if (event.key.length === 1 && event.key !== ' ') search.value?.focus(); return; }
  event.preventDefault();
  (to() ?? search.value)?.focus();
}
// People double-click in Lumen. The second click belongs to the first, and not to what came or went under the pointer:
// below this window can be the button that sends something to Program.
let changedAt = 0;
watch(open, () => { changedAt = performance.now(); }, { flush: 'sync' });
useEventListener(window, 'click', (event: MouseEvent) => {
  if (event.detail > 1 && event.timeStamp - changedAt < 600) { event.preventDefault(); event.stopPropagation(); }
}, { capture: true });
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="scene-picker-dialog" layout="structured" @open-auto-focus="opened" @close-auto-focus="emit('closed', $event)">
      <DialogHeader class="dialog-heading"><span class="dialog-heading-icon" aria-hidden="true"><Layers /></span><div class="dialog-heading-copy"><DialogTitle>{{ slides ? 'Choose what to show' : 'Choose a scene' }}</DialogTitle><DialogDescription>{{ description }}</DialogDescription></div></DialogHeader>
      <div class="scene-picker-top">
        <div class="scene-picker-search" data-field-group><Search :size="15" aria-hidden="true" /><input ref="search" v-model="query" type="text" :aria-label="`Find a ${kind}`" :placeholder="`Find a ${kind}…`" autocomplete="off" spellcheck="false" @keydown="searchKeys" /><button v-if="query" type="button" aria-label="Clear search" @click="query = ''; search?.focus()"><X :size="13" /></button></div>
        <div v-if="slides" class="inspector-segmented scene-picker-kinds" role="group" aria-label="Show"><button v-for="(label, id) in { scene: 'Scenes', slide: 'Slides' }" :key="id" type="button" :aria-pressed="kind === id" @click="kind = id">{{ label }}<small v-if="query.trim()">{{ count(found[id]) }}</small></button></div>
      </div>
      <p class="sr-only" role="status">{{ query.trim() && total ? `${total} ${kind}${total === 1 ? '' : 's'}` : '' }}</p>
      <div ref="body" class="dialog-body scene-picker-body" tabindex="-1" @keydown="tileKeys">
        <template v-for="group in shown" :key="group.name">
          <h3 v-if="group.name" class="scene-picker-heading">{{ group.name }}</h3>
          <div class="scene-picker-grid" role="group" :aria-label="group.name || 'Scenes'">
            <button v-for="choice in group.choices" :key="choice.id" type="button" class="scene-tile" :class="{ 'is-next': choice === first }" :aria-pressed="choice.id === value" :title="choice.name" @click="choose(choice.id)">
              <span class="scene-tile-picture" aria-hidden="true"><SceneThumbnail v-if="choice.scene" :scene="choice.scene" :sources="choice.sources ?? studio.state?.sources ?? []" :items="choice.items" /><Radio v-else :size="18" /><span v-if="choice.id === FOLLOW_PROGRAM" class="scene-tile-badge">Program</span></span>
              <span class="scene-tile-name"><span>{{ choice.name }}</span><Check v-if="choice.id === value" :size="14" aria-hidden="true" /></span>
            </button>
          </div>
        </template>
        <div v-if="!total" class="scene-picker-empty"><EmptyStateIcon :subject="count(all[kind]) ? 'search' : kind === 'scene' ? 'studio' : 'presentation'" /><p>{{ count(all[kind]) ? `No ${kind} matches “${query.trim()}”.` : kind === 'scene' ? 'No scenes yet. Create one in Studio.' : 'No slides yet. Create a presentation first.' }}</p></div>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global(.workspace-dialog-panel.scene-picker-dialog) { width: min(880px, calc(100vw - 24px)); max-width: calc(100vw - 24px); height: min(640px, var(--workspace-dialog-available-height, 90dvh)); }
.scene-picker-top { display: flex; flex-shrink: 0; gap: 10px; margin: 0 24px 16px; }
.scene-picker-search { display: flex; flex: 1; align-items: center; gap: 9px; min-width: 0; padding: 0 10px 0 12px; height: 38px; border: 1px solid var(--border-hair); border-radius: 9px; background: var(--surface-1); color: var(--text-muted); }
.scene-picker-search:focus-within { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.scene-picker-search > input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; background: transparent; color: var(--text-primary); font-size: 13px; outline: none; }
.scene-picker-search > button { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 6px; }
.scene-picker-search > button:hover { background: var(--bg-hover); color: var(--text-primary); }
.scene-picker-kinds { flex: none; width: 190px; margin: 0; }
.scene-picker-body { position: relative; border-top: 1px solid var(--border-hair); outline: none; }
.scene-picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
.scene-picker-heading { margin: 22px 0 9px; color: var(--text-muted); font-size: 11.5px; font-weight: 600; }
.scene-picker-heading:first-child { margin-top: 0; }
.scene-tile { position: relative; display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 6px 6px 9px; border: 1px solid var(--border-hair); border-radius: 10px; background: #ffffff04; color: var(--text-primary); text-align: left; cursor: pointer; transition: border-color .14s, background-color .14s; }
.scene-tile:hover { border-color: var(--border-glow); background: var(--bg-hover); }
.scene-tile:focus-visible, .scene-picker-top:has(input:focus) ~ .scene-picker-body .scene-tile.is-next { outline: 2px solid var(--accent); outline-offset: 2px; }
.scene-tile-picture { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 6px; background: #0e1215; color: var(--text-subtle); }
/* A dark scene keeps an edge on a dark tile. */
.scene-tile-picture::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--border-hair); }
.scene-tile-badge { position: absolute; left: 5px; top: 5px; display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border-radius: 4px; background: #000000b3; color: var(--text-primary); font-size: 9px; font-weight: 600; letter-spacing: .03em; line-height: 1.6; }
.scene-tile-badge::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: var(--status-live); }
.scene-tile-name { display: flex; align-items: flex-start; gap: 6px; padding: 0 3px; font-size: 12px; font-weight: 550; line-height: 1.4; }
.scene-tile-name > span { display: -webkit-box; flex: 1; min-width: 0; overflow: hidden; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.scene-tile-name > svg { flex: none; margin-top: 1px; }
.scene-picker-empty { display: flex; flex-direction: column; justify-content: center; gap: 12px; min-height: 200px; height: 100%; color: var(--text-muted); font-size: 12px; text-align: center; overflow-wrap: anywhere; }
@media (max-width: 540px) { .scene-picker-top { flex-wrap: wrap; margin: 0 18px 14px; } .scene-picker-search { flex-basis: 100%; } .scene-picker-kinds { width: 100%; } .scene-picker-grid { grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; } }
@media (pointer: coarse) { .scene-picker-search { height: 44px; } .scene-picker-search > input { font-size: 16px; } .scene-picker-search > button { width: 36px; height: 36px; } }
</style>
