<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, Eye, LayoutGrid, LayoutTemplate, Plus, Search, Sparkles, X } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import SceneTemplatePreview from './SceneTemplatePreview.vue';
import {
  SCENE_TEMPLATES,
  SCENE_TEMPLATE_CATEGORIES,
  defaultSlotBindings,
  slotBindingOptions,
  type SceneTemplate,
  type SceneTemplateCategoryId,
  type SlotBindings,
} from '@/lib/studio/scene-templates';
import { useStudioStore } from '@/stores/studio';
import { useContentStore } from '@/stores/content';
import { useSourceStillPosters, type SourceStillInput } from '@/composables/useSourceStillPosters';
import { mediaAssetUrl } from '@/lib/studio/media-library';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ 'update:open': [value: boolean] }>();

const studio = useStudioStore();
const content = useContentStore();

const activeCategory = ref<'all' | SceneTemplateCategoryId>('all');
const query = ref('');
const previewMode = ref<'wireframe' | 'example'>('wireframe');
const selectedId = ref<string | null>(null);
const hoveredId = ref<string | null>(null);
const sceneName = ref('');
const bindings = ref<SlotBindings>({});
const creating = ref(false);

const sources = computed(() => studio.state?.sources ?? []);
const channels = computed(() => content.channels);

// Reuse existing cached camera/screen stills when open so hover previews show the room's real camera!
const stillInputs = computed<SourceStillInput[]>(() => {
  if (!props.open) return [];
  const items: SourceStillInput[] = [];
  for (const source of sources.value) {
    if (!['camera', 'screen'].includes(source.kind)) continue;
    const track = studio.sourceStream(source.id)?.getVideoTracks().find(t => t.readyState === 'live');
    if (track) items.push({ id: source.id, track });
  }
  return items;
});
const sourceStills = useSourceStillPosters(stillInputs);

const cameraStills = computed(() => {
  const cams = sources.value.filter(s => s.kind === 'camera');
  const screens = sources.value.filter(s => s.kind === 'screen');
  const slideshow = sources.value.find(s => s.kind === 'slideshow' && s.slideshow?.slides.length);
  return {
    primary: cams[0] ? sourceStills[cams[0].id] : undefined,
    secondary: cams[1] ? sourceStills[cams[1].id] : undefined,
    screen: screens[0] ? sourceStills[screens[0].id] : undefined,
    slideshow: slideshow?.slideshow?.slides[0]?.url ? mediaAssetUrl(slideshow.slideshow.slides[0].url) : undefined,
  };
});

const categoryCounts = computed(() => {
  const counts: Record<string, number> = { all: SCENE_TEMPLATES.length };
  for (const cat of SCENE_TEMPLATE_CATEGORIES) {
    counts[cat.id] = SCENE_TEMPLATES.filter(t => t.category === cat.id).length;
  }
  return counts;
});

const filteredTemplates = computed(() => {
  const term = query.value.trim().toLocaleLowerCase();
  return SCENE_TEMPLATES.filter(template => {
    if (activeCategory.value !== 'all' && template.category !== activeCategory.value) return false;
    if (!term) return true;
    const haystack = `${template.name} ${template.description} ${template.tags.join(' ')}`.toLocaleLowerCase();
    return haystack.includes(term);
  });
});

const selectedTemplate = computed<SceneTemplate | null>(
  () => SCENE_TEMPLATES.find(item => item.id === selectedId.value) ?? null,
);

const autoChannelNames = computed(() => {
  const tpl = selectedTemplate.value;
  if (!tpl) return [];
  const names: string[] = [];
  for (const slot of tpl.slots) {
    const val = bindings.value[slot.key];
    if (val?.startsWith('ch:')) {
      const ch = channels.value.find(c => c.id === val.slice(3));
      if (ch && !names.includes(ch.name)) names.push(ch.name);
    }
  }
  return names;
});

watch(() => props.open, isOpen => {
  if (!isOpen) return;
  void content.ensureLoaded();
  activeCategory.value = 'all';
  query.value = '';
  selectedId.value = null;
  hoveredId.value = null;
  sceneName.value = '';
  bindings.value = {};
  creating.value = false;
});

function selectTemplate(template: SceneTemplate) {
  selectedId.value = template.id;
  sceneName.value = template.name;
  bindings.value = defaultSlotBindings(template, sources.value, channels.value);
}

function optionsFor(slotKey: string) {
  const slot = selectedTemplate.value?.slots.find(item => item.key === slotKey);
  if (!slot) return [];
  return slotBindingOptions(slot.role, sources.value, channels.value);
}

function updateBinding(slotKey: string, value: string) {
  bindings.value = { ...bindings.value, [slotKey]: value };
}

function close() {
  if (!creating.value) emit('update:open', false);
}

async function createBlank() {
  if (creating.value) return;
  creating.value = true;
  try {
    await studio.addScene(false);
    emit('update:open', false);
  } catch { /* studio store reports errors */ }
  finally { creating.value = false; }
}

async function createFromTemplate(template = selectedTemplate.value) {
  if (!template || creating.value) return;
  creating.value = true;
  try {
    const currentBindings = selectedId.value === template.id
      ? bindings.value
      : defaultSlotBindings(template, sources.value, channels.value);
    const chosenName = selectedId.value === template.id ? sceneName.value : template.name;
    await studio.addSceneFromTemplate(template, currentBindings, chosenName, channels.value);
    emit('update:open', false);
  } catch { /* studio store reports errors */ }
  finally { creating.value = false; }
}
</script>

<template>
  <Dialog :open="open" @update:open="val => !creating && emit('update:open', val)">
    <DialogContent
      class="studio-dialog scene-template-dialog"
      :show-close-button="!creating"
      @keydown.space.stop
      @escape-key-down="creating && $event.preventDefault()"
      @interact-outside="creating && $event.preventDefault()"
    >
      <DialogHeader class="tpl-header">
        <div class="tpl-header-main">
          <span class="tpl-header-icon" aria-hidden="true"><LayoutTemplate :size="18" /></span>
          <div>
            <DialogTitle>New scene</DialogTitle>
            <DialogDescription>Choose a broadcast layout or start from a blank canvas. Hover any layout to preview it live.</DialogDescription>
          </div>
        </div>
        <button type="button" class="s-button tpl-blank-top" :disabled="creating" @click="createBlank">
          <Plus :size="13" />
          <span>Blank scene</span>
        </button>
      </DialogHeader>

      <div class="tpl-toolbar">
        <div class="tpl-categories" role="tablist" aria-label="Template categories">
          <button
            type="button"
            role="tab"
            :aria-selected="activeCategory === 'all'"
            @click="activeCategory = 'all'"
          >All <small>{{ categoryCounts.all }}</small></button>
          <button
            v-for="cat in SCENE_TEMPLATE_CATEGORIES"
            :key="cat.id"
            type="button"
            role="tab"
            :aria-selected="activeCategory === cat.id"
            @click="activeCategory = cat.id"
          >{{ cat.label }} <small>{{ categoryCounts[cat.id] }}</small></button>
        </div>

        <div class="tpl-tools-right">
          <label class="tpl-search" data-field-group>
            <Search :size="13" />
            <input
              v-model="query"
              type="text"
              aria-label="Filter scene templates"
              placeholder="Search layouts…"
              @keydown.esc.stop="query = ''"
            />
            <button v-if="query" type="button" class="s-icon" aria-label="Clear template search" @click="query = ''"><X :size="12" /></button>
          </label>
          <div class="tpl-view-toggle" role="group" aria-label="Template preview style">
            <button type="button" :aria-pressed="previewMode === 'wireframe'" title="Show layout wireframe (hover to fill)" @click="previewMode = 'wireframe'">
              <LayoutGrid :size="12" /><span>Wireframe</span>
            </button>
            <button type="button" :aria-pressed="previewMode === 'example'" title="Show filled production examples" @click="previewMode = 'example'">
              <Eye :size="12" /><span>Example</span>
            </button>
          </div>
        </div>
      </div>

      <div class="tpl-grid-scroll">
        <div v-if="filteredTemplates.length" class="tpl-grid">
          <button
            v-for="template in filteredTemplates"
            :key="template.id"
            type="button"
            class="tpl-card"
            :class="{ 'is-selected': selectedId === template.id }"
            :data-template-id="template.id"
            :aria-pressed="selectedId === template.id"
            @mouseenter="hoveredId = template.id"
            @mouseleave="hoveredId === template.id && (hoveredId = null)"
            @focus="hoveredId = template.id"
            @blur="hoveredId === template.id && (hoveredId = null)"
            @click="selectTemplate(template)"
            @dblclick="createFromTemplate(template)"
          >
            <div class="tpl-card-art">
              <SceneTemplatePreview
                :template="template"
                :show-example="previewMode === 'example' || selectedId === template.id || hoveredId === template.id"
                :camera-still="cameraStills.primary"
                :secondary-camera-still="cameraStills.secondary"
                :screen-still="cameraStills.screen"
                :slideshow-still="cameraStills.slideshow"
              />
              <span v-if="selectedId === template.id" class="tpl-selected-badge" aria-hidden="true"><Check :size="11" /></span>
            </div>
            <div class="tpl-card-meta">
              <strong>{{ template.name }}</strong>
              <p>{{ template.description }}</p>
              <div class="tpl-card-chips">
                <span v-for="slot in template.slots" :key="slot.key">{{ slot.label }}</span>
                <span v-if="!template.slots.length">Ready to edit</span>
              </div>
            </div>
          </button>
        </div>
        <div v-else class="tpl-empty">
          <b>No matching layouts</b>
          <p>Try searching for “camera”, “scripture”, “portrait”, “timer”, or “pip”.</p>
          <button type="button" class="s-button" @click="activeCategory = 'all'; query = ''">Show all layouts</button>
        </div>
      </div>

      <footer class="tpl-footer">
        <template v-if="selectedTemplate">
          <div class="tpl-config-fields">
            <label class="tpl-inline-field tpl-name-field">
              <span>Scene name</span>
              <input v-model="sceneName" type="text" aria-label="New scene name" maxlength="100" :disabled="creating" @keydown.enter.prevent="createFromTemplate()" />
            </label>
            <label v-for="slot in selectedTemplate.slots" :key="slot.key" class="tpl-inline-field">
              <span>{{ slot.label }}</span>
              <select
                :aria-label="`${slot.label} source`"
                :value="bindings[slot.key] ?? 'placeholder'"
                :disabled="creating"
                @change="updateBinding(slot.key, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="opt in optionsFor(slot.key)" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
              </select>
            </label>
          </div>
          <div class="tpl-footer-actions">
            <span v-if="autoChannelNames.length" class="tpl-auto-note"><Sparkles :size="11" />Auto-connects {{ autoChannelNames.join(', ') }}</span>
            <button type="button" class="s-button" :disabled="creating" @click="close">Cancel</button>
            <button type="button" class="s-button primary tpl-create-btn" :disabled="creating" @click="createFromTemplate()">
              <Check :size="13" />
              <span>{{ creating ? 'Creating…' : 'Create scene' }}</span>
            </button>
          </div>
        </template>
        <template v-else>
          <p class="tpl-footer-hint">Hover any layout to preview it live. Click one to connect your sources, or double-click to create immediately.</p>
          <div class="tpl-footer-actions">
            <button type="button" class="s-button" :disabled="creating" @click="close">Cancel</button>
            <button type="button" class="s-button primary tpl-create-btn" :disabled="creating" @click="createBlank">
              <Plus :size="13" />
              <span>Blank scene</span>
            </button>
          </div>
        </template>
      </footer>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global(.studio-dialog.scene-template-dialog) {
  width: min(1060px, calc(100vw - 32px)) !important;
  max-width: 1060px !important;
  max-height: min(88dvh, 840px) !important;
  display: flex !important;
  flex-direction: column !important;
  padding: 0 !important;
  overflow: hidden !important;
  gap: 0 !important;
}
.tpl-header {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 52px 16px 24px;
  border-bottom: 1px solid var(--border-hair);
  flex-shrink: 0;
}
.tpl-header-main { display: flex; align-items: center; gap: 12px; min-width: 0; }
.tpl-header-icon {
  display: grid; place-items: center; width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 9px; background: color-mix(in srgb, var(--accent) 12%, var(--surface-2)); color: var(--accent);
}
.tpl-blank-top { flex-shrink: 0; gap: 6px; font-size: 11px; padding: 7px 12px; }

.tpl-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  padding: 12px 24px;
  border-bottom: 1px solid var(--border-hair);
  background: color-mix(in srgb, var(--surface-2) 45%, var(--surface-1));
  flex-shrink: 0;
}
.tpl-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}
.tpl-categories button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  transition: background-color 120ms, color 120ms, border-color 120ms;
}
.tpl-categories button small { font-size: 10px; opacity: 0.65; }
.tpl-categories button:hover { color: var(--text-primary); background: var(--surface-2); }
.tpl-categories button[aria-selected="true"] {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-color: color-mix(in srgb, var(--accent) 32%, transparent);
}

.tpl-tools-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.tpl-search {
  display: flex; align-items: center; gap: 6px; padding: 0 8px; height: 30px; width: 185px;
  border: 1px solid var(--border-hair); border-radius: 7px; background: var(--surface-2); color: var(--text-muted);
}
.tpl-search:focus-within { border-color: var(--accent); }
.tpl-search input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--text-primary); font-size: 11px; outline: none; }
.tpl-search .s-icon { width: 20px; height: 20px; }

.tpl-view-toggle {
  display: flex; gap: 2px; padding: 2px; border-radius: 7px;
  background: var(--surface-0, #101215); border: 1px solid var(--border-hair);
}
.tpl-view-toggle button {
  display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 8px;
  border-radius: 5px; font-size: 10px; color: var(--text-muted);
}
.tpl-view-toggle button[aria-pressed="true"] {
  background: var(--surface-3, #272a30); color: var(--text-primary);
}

.tpl-grid-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 24px 20px;
}
.tpl-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}
.tpl-card {
  display: flex;
  flex-direction: column;
  text-align: left;
  padding: 9px;
  border: 1px solid var(--border-hair);
  border-radius: 11px;
  background: var(--surface-2);
  color: var(--text-primary);
  transition: border-color 140ms, background-color 140ms, transform 140ms;
}
.tpl-card:hover {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-glow));
  background: color-mix(in srgb, var(--surface-3) 65%, var(--surface-2));
}
.tpl-card.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, var(--surface-2));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 30%, transparent);
}
.tpl-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tpl-card-art { position: relative; width: 100%; }
.tpl-selected-badge {
  position: absolute; top: 7px; right: 7px; display: grid; place-items: center;
  width: 20px; height: 20px; border-radius: 50%; background: var(--accent); color: #101418;
  box-shadow: 0 2px 6px #0006;
}
.tpl-card-meta { display: flex; flex-direction: column; gap: 4px; padding: 10px 3px 2px; flex: 1; }
.tpl-card-meta strong { font-size: 12px; font-weight: 500; color: var(--text-primary); line-height: 1.3; }
.tpl-card-meta p { margin: 0; font-size: 11px; line-height: 1.45; color: var(--text-muted); }
.tpl-card-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: auto; padding-top: 7px; }
.tpl-card-chips span {
  font-size: 9px; padding: 2px 6px; border-radius: 4px;
  background: #ffffff08; border: 1px solid var(--border-hair); color: var(--text-subtle);
}

.tpl-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px; padding: 48px 16px; text-align: center; color: var(--text-muted);
}
.tpl-empty b { font-size: 13px; color: var(--text-primary); font-weight: 500; }
.tpl-empty p { margin: 0 0 6px; font-size: 11px; }

.tpl-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 14px 24px 16px;
  border-top: 1px solid var(--border-hair);
  background: var(--surface-1);
  flex-shrink: 0;
}
.tpl-footer-hint { margin: 0; font-size: 11px; color: var(--text-muted); align-self: center; }
.tpl-config-fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
  flex: 1;
  min-width: 0;
}
.tpl-inline-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 10px;
  color: var(--text-muted);
  min-width: 145px;
  flex: 1 1 155px;
  max-width: 220px;
}
.tpl-name-field { min-width: 170px; max-width: 240px; }
.tpl-inline-field input, .tpl-inline-field select {
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--border-glow);
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--text-primary);
  font-size: 11px;
  min-width: 0;
}
.tpl-inline-field input:focus, .tpl-inline-field select:focus { outline: none; border-color: var(--accent); }
.tpl-footer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; margin-left: auto; }
.tpl-auto-note {
  display: inline-flex; align-items: center; gap: 5px; font-size: 10px;
  color: var(--accent); padding: 4px 8px; border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.tpl-create-btn { gap: 6px; font-size: 11px; padding: 7px 14px; }

@media (max-width: 900px) {
  .tpl-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .tpl-grid { grid-template-columns: 1fr; }
  .tpl-header { flex-wrap: wrap; padding-right: 44px; }
  .tpl-tools-right { width: 100%; }
  .tpl-search { flex: 1; }
}
</style>
