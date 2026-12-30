<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { Check, Search } from 'lucide-vue-next';
import { addFont } from '@/lib/fonts';
import { recentFonts, rememberFont } from '@/lib/recent-fonts';
import { fontById, FONT_KINDS, FONTS, type FontKind, type LumenFont } from '../../../../shared/fonts.js';

/** Every font Lumen has, sorted by kind and written in itself. */
const props = defineProps<{ value: string | null }>();
const emit = defineEmits<{ choose: [font: string]; preview: [font: string | null] }>();
type Shelf = 'all' | 'recent' | FontKind;
const list = useId(), query = ref(''), shelf = ref<Shelf>('all'), active = ref(''), rows = ref<HTMLElement | null>(null);
// The order stays while the list is open, so a second choice is where the eye left it.
const recent = recentFonts.value.flatMap(id => fontById(id) ?? []);
const shelves = [
  { id: 'all' as Shelf, label: 'All fonts', count: FONTS.length }, ...(recent.length ? [{ id: 'recent' as Shelf, label: 'Recent', count: recent.length }] : []),
  ...FONT_KINDS.map(kind => ({ id: kind.id as Shelf, label: kind.label, count: FONTS.filter(font => font.kind === kind.id).length })),
];
const groups = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const wanted = (font: LumenFont) => words.every(word => font.name.toLowerCase().includes(word));
  const all = [{ id: 'recent', label: 'Recent', fonts: recent }, ...FONT_KINDS.map(kind => ({ ...kind, fonts: FONTS.filter(font => font.kind === kind.id) }))];
  // A search looks everywhere: whoever types a name should not have to know its kind.
  return all.filter(group => words.length ? group.id !== 'recent' : shelf.value === 'all' || shelf.value === group.id)
    .map(group => ({ ...group, fonts: words.length ? group.fonts.filter(wanted) : group.fonts })).filter(group => group.fonts.length);
});
const options = computed(() => groups.value.flatMap(group => group.fonts.map(font => ({ key: `${group.id}-${font.id}`, font }))));
const option = (key: string) => rows.value?.querySelector<HTMLElement>(`[data-key="${key}"]`);
watch(query, () => { active.value = query.value.trim() ? options.value[0]?.key ?? '' : ''; rows.value?.scrollTo({ top: 0 }); });
watch(shelf, () => { active.value = ''; rows.value?.scrollTo({ top: 0 }); });

function choose(font: LumenFont) { stop(); rememberFont(font.id); emit('choose', font.id); }
function keydown(event: KeyboardEvent) {
  const at = options.value.findIndex(entry => entry.key === active.value), last = options.value.length - 1;
  const to = { ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), PageDown: Math.min(last, at + 8), PageUp: Math.max(0, at - 8) }[event.key];
  if (event.key === 'Enter' && options.value[at]) { event.preventDefault(); choose(options.value[at].font); }
  if (to === undefined || last < 0) return;
  event.preventDefault();
  active.value = options.value[to].key;
  option(active.value)?.scrollIntoView({ block: 'nearest' });
  rest(options.value[to].font);
}
// Resting on a font shows it on the slide. Passing over the list on the way elsewhere does not.
let resting: ReturnType<typeof setTimeout> | undefined;
function stop() { clearTimeout(resting); }
function rest(font: LumenFont) { stop(); resting = setTimeout(() => emit('preview', font.id), 120); }
function leave() { stop(); emit('preview', null); }
onBeforeUnmount(stop);
onMounted(async () => {
  // Only names the browser really shows make it fetch their file, so this costs nothing yet.
  for (const font of FONTS) addFont(font.id);
  const current = options.value.find(entry => entry.font.id === props.value && !entry.key.startsWith('recent'));
  if (!current) return;
  active.value = current.key;
  await nextTick();
  option(current.key)?.scrollIntoView({ block: 'center' });
});
</script>

<template>
  <div class="font-list">
    <label class="font-search"><Search :size="14" /><input v-model="query" type="text" role="combobox" aria-expanded="true" :aria-controls="list" :aria-activedescendant="active ? `${list}-${active}` : undefined" aria-label="Search fonts" placeholder="Search fonts" autocomplete="off" spellcheck="false" @keydown="keydown" /></label>
    <nav aria-label="Kinds of fonts"><button v-for="entry in shelves" :key="entry.id" type="button" :aria-pressed="!query.trim() && shelf === entry.id" @click="query = ''; shelf = entry.id"><span>{{ entry.label }}</span><small>{{ entry.count }}</small></button></nav>
    <div :id="list" ref="rows" class="font-rows" role="listbox" aria-label="Fonts" tabindex="-1" @pointerleave="leave">
      <div v-for="group in groups" :key="group.id" role="group" :aria-label="group.label">
        <h4 v-if="groups.length > 1 || query.trim()">{{ group.label }}</h4>
        <button v-for="font in group.fonts" :id="`${list}-${group.id}-${font.id}`" :key="font.id" type="button" role="option" tabindex="-1" :data-key="`${group.id}-${font.id}`" :aria-label="font.name" :aria-selected="font.id === value" :class="{ 'is-active': active === `${group.id}-${font.id}` }" @pointermove="active !== `${group.id}-${font.id}` && (active = `${group.id}-${font.id}`, rest(font))" @click="choose(font)">
          <span v-if="font.id === 'dseg7-classic'">{{ font.name }}<b :style="{ fontFamily: font.css }">12:45</b></span><span v-else :style="{ fontFamily: font.css, fontSize: `${font.scale}em` }">{{ font.name }}</span><Check v-if="font.id === value" :size="14" />
        </button>
      </div>
      <p v-if="!groups.length">No font matches “{{ query.trim() }}”.</p>
    </div>
  </div>
</template>

<style scoped>
.font-list { container: font-list / inline-size; display: grid; grid-template-columns: 124px minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr); min-height: 0; height: min(440px, 62vh); }
.font-search { grid-column: 1 / -1; display: flex; align-items: center; gap: 9px; padding: 0 14px; border-bottom: 1px solid var(--border-hair); color: var(--text-muted); }
.font-search > input { flex: 1; min-width: 0; height: 44px; padding: 0; border: 0; background: transparent; color: var(--text-primary); font-size: 13px; outline: none; }
.font-search > input::placeholder { color: var(--text-subtle); opacity: 1; }
nav { grid-row: 2 / -1; display: flex; flex-direction: column; gap: 1px; padding: 8px; border-right: 1px solid var(--border-hair); overflow-y: auto; scrollbar-width: none; }
nav > button { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex: none; height: 30px; padding: 0 8px; border-radius: 6px; color: var(--text-muted); font-size: 11px; text-align: left; white-space: nowrap; }
nav > button:hover { color: var(--text-primary); background: var(--bg-hover); }
nav small { color: var(--text-subtle); font-size: 10px; font-variant-numeric: tabular-nums; }
.font-rows { grid-row: 2 / -1; position: relative; min-height: 0; padding: 0 6px 8px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, .18) transparent; outline: none; }
.font-rows > div:first-child { padding-top: 8px; } .font-rows > div:has(h4) { padding-top: 0; }
h4 { position: sticky; top: 0; z-index: 1; margin: 0; padding: 12px 8px 6px; background: var(--overlay-surface); color: var(--text-subtle); font-size: 10px; font-weight: 500; }
.font-rows button { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; height: 36px; padding: 0 8px; border-radius: 6px; color: var(--text-primary); font-size: 17px; text-align: left; content-visibility: auto; contain-intrinsic-size: auto 36px; }
.font-rows button.is-active { background: var(--bg-hover); }
.font-rows button[aria-selected="true"] { color: var(--accent); }
.font-rows button > span { min-width: 0; line-height: 36px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.font-rows button b { margin-left: 10px; font-weight: 400; }
.font-rows button > svg { flex: none; }
.font-rows > p { margin: 0; padding: 40px 12px; color: var(--text-subtle); font-size: 12px; text-align: center; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
/* Without room for the kinds on the side, they are a row to swipe through. */
@container font-list (max-width: 350px) { .font-search, nav, .font-rows { grid-column: 1 / -1; } nav { grid-row: 2; flex-direction: row; border-right: 0; border-bottom: 1px solid var(--border-hair); overflow: auto hidden; } .font-rows { grid-row: 3; } }
@media (pointer: coarse) { nav > button, .font-rows button { height: 44px; } .font-search > input { font-size: 16px; } }
</style>
