<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Presentation, Music2, Timer, FilePlus2, Type, FileText, Images } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import PreviewSurface from '@/components/dashboard/PreviewSurface.vue';
import BackgroundPresetPicker from '@/components/appearance/BackgroundPresetPicker.vue';
import { useChannelOperations } from '@/composables/useChannelOperations';
import { newChannelKind, pendingDocumentImport } from '@/composables/useNewChannel';
import { backgroundPresets, presetBackground } from '@/lib/background-presets';
import { describeError, type DescribedError } from '@/lib/errors';
import { startingLook } from '@/lib/slide-start';
import { useContentStore } from '@/stores/content';
import type { Background, Item } from '@/types';

/** Create a channel with its name and starting point decided up front, and
 * see a presentation's first slide before anything is saved. */
type Kind = 'presentation' | 'lyrics' | 'timer';
type Start = 'blank' | 'title' | 'pdf' | 'powerpoint';
const KINDS = {
  presentation: { label: 'Presentation', icon: Presentation, title: 'New presentation', description: 'Slides for prayer, announcements, media and documents.',
    nameLabel: 'Presentation name', placeholder: 'e.g. Sunday service', create: 'Create presentation' },
  lyrics: { label: 'Lyrics', icon: Music2, title: 'New Lyrics channel', description: 'Song lyrics from your library, cued line by line.',
    nameLabel: 'Channel name', placeholder: 'e.g. Worship set', create: 'Create Lyrics channel' },
  timer: { label: 'Timer', icon: Timer, title: 'New timer', description: 'Countdowns and clocks for the stage and your screens.',
    nameLabel: 'Timer name', placeholder: 'e.g. Service countdown', create: 'Create timer' },
} as const;
const STARTS = [
  { value: 'blank', label: 'Blank', detail: 'Add slides as you go', icon: FilePlus2 },
  { value: 'title', label: 'Title slide', detail: 'Open with a welcome', icon: Type },
  { value: 'pdf', label: 'PDF', detail: 'Each page becomes a slide', icon: FileText },
  { value: 'powerpoint', label: 'PowerPoint', detail: 'Import static slides', icon: Presentation },
] as const;
const defaultBackground = () => presetBackground(backgroundPresets.find(preset => preset.name === 'Midnight') ?? backgroundPresets[0]);

const ops = useChannelOperations(), content = useContentStore();
const kind = ref<Kind>('presentation'), name = ref(''), start = ref<Start>('blank');
const title = ref(''), lineAbove = ref(''), background = ref<Background>(defaultBackground());
const busy = ref(false), error = ref<DescribedError | null>(null), nameInput = ref<HTMLInputElement>();
const open = computed({ get: () => !!newChannelKind.value, set: value => { if (!value && !busy.value) newChannelKind.value = null; } });
watch(newChannelKind, value => {
  if (!value) return;
  kind.value = value === 'lyrics' || value === 'timer' ? value : 'presentation';
  name.value = ''; start.value = 'blank'; title.value = ''; lineAbove.value = ''; background.value = defaultBackground(); error.value = null;
  void nextTick(() => nameInput.value?.focus());
});
const info = computed(() => KINDS[kind.value]);
const startsFromTitle = computed(() => kind.value === 'presentation' && start.value === 'title');
/** The first slide exactly as it will be saved: a One thought slide, whose
 * optional small line sits above the large message. */
const titleSlide = computed<Item>(() => {
  const message = title.value.trim() || name.value.trim() || 'Welcome', above = lineAbove.value.trim();
  return { id: 'new_title_slide', type: 'text', layout: 'statement', durationMs: 0, reference: '',
    title: above || message, body: above ? message : '',
    background: background.value, typography: startingLook(content.content.settings, [], { weight: 600 }) };
});
const placeholder = computed(() => {
  if (kind.value === 'lyrics') return { icon: Music2, heading: name.value.trim() || 'Lyrics', text: 'Build a setlist from your song library, then cue each line live.' };
  if (kind.value === 'timer') return { icon: Timer, heading: name.value.trim() || 'Timer', text: 'Set the countdown, style and messages once the timer opens.' };
  if (start.value === 'pdf' || start.value === 'powerpoint') return { icon: FileText, heading: start.value === 'pdf' ? 'Choose a PDF next' : 'Choose a PowerPoint next', text: 'You’ll review every page before it becomes a slide.' };
  return { icon: Images, heading: name.value.trim() || 'Untitled presentation', text: 'Add prayer points, images, videos or documents next.' };
});
const footerNote = computed(() => startsFromTitle.value ? 'The title slide is saved with the presentation.' : kind.value === 'presentation' && start.value !== 'blank' ? 'The import opens as soon as the presentation is ready.' : 'It opens as soon as it’s created.');

async function create() {
  if (busy.value) return;
  busy.value = true; error.value = null;
  let created: { channelId: string; playlistId: string };
  try {
    const { id: _preview, ...firstItem } = titleSlide.value;
    created = await ops.add(kind.value, name.value, startsFromTitle.value ? firstItem : undefined);
  } catch (cause) {
    error.value = describeError(cause, 'This channel could not be created. Try again.');
    return;
  } finally { busy.value = false; }
  if (kind.value === 'presentation' && (start.value === 'pdf' || start.value === 'powerpoint')) pendingDocumentImport.value = { channelId: created.channelId, kind: start.value };
  // Close first: opening the channel navigates, and navigation closes dialogs.
  newChannelKind.value = null;
  await nextTick();
  await ops.focus(created.channelId);
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="new-channel-dialog" layout="structured" :show-close-button="!busy" @escape-key-down="busy && $event.preventDefault()" @interact-outside="busy && $event.preventDefault()">
      <DialogHeader class="dialog-heading">
        <span class="dialog-heading-icon" aria-hidden="true"><component :is="info.icon" /></span>
        <div class="dialog-heading-copy"><DialogTitle>{{ info.title }}</DialogTitle><DialogDescription>{{ info.description }}</DialogDescription></div>
      </DialogHeader>
      <form class="dialog-form" @submit.prevent="create">
        <div class="dialog-body new-channel-body">
          <div class="new-channel-fields">
            <div class="new-channel-kinds" role="group" aria-label="Channel type">
              <button v-for="(option, value) in KINDS" :key="value" type="button" :aria-pressed="kind === value" :disabled="busy" @click="kind = value"><component :is="option.icon" :size="15" aria-hidden="true" />{{ option.label }}</button>
            </div>
            <label class="new-channel-field"><span>{{ info.nameLabel }}</span><input ref="nameInput" v-model="name" :placeholder="info.placeholder" maxlength="100" autocomplete="off" :disabled="busy" /></label>
            <fieldset v-if="kind === 'presentation'" class="new-channel-field new-channel-starts" :disabled="busy">
              <legend>Start with</legend>
              <div class="new-channel-start-grid">
                <button v-for="option in STARTS" :key="option.value" type="button" :aria-pressed="start === option.value" @click="start = option.value">
                  <span class="new-channel-start-icon"><component :is="option.icon" :size="16" aria-hidden="true" /></span><span><b>{{ option.label }}</b><small>{{ option.detail }}</small></span>
                </button>
              </div>
            </fieldset>
            <template v-if="startsFromTitle">
              <label class="new-channel-field"><span>Line above<small>Optional</small></span><input v-model="lineAbove" placeholder="e.g. Welcome to" maxlength="120" :disabled="busy" /></label>
              <label class="new-channel-field"><span>Title</span><input v-model="title" :placeholder="name.trim() || 'Welcome'" maxlength="200" :disabled="busy" /></label>
              <div class="new-channel-field"><span>Background</span><BackgroundPresetPicker v-model="background" label="Title slide backgrounds" :disabled="busy" /></div>
            </template>
            <Notice v-if="error" :message="error.message" :details="error.details" />
          </div>
          <aside class="new-channel-preview" aria-label="Preview">
            <div class="new-channel-preview-heading"><span>Preview</span><small>16:9</small></div>
            <div class="new-channel-screen">
              <PreviewSurface v-if="startsFromTitle" :item="titleSlide" />
              <div v-else class="new-channel-placeholder"><component :is="placeholder.icon" :size="26" aria-hidden="true" /><b>{{ placeholder.heading }}</b><p>{{ placeholder.text }}</p></div>
            </div>
            <p class="new-channel-preview-note">{{ startsFromTitle ? 'Your audience sees this slide first.' : kind === 'presentation' ? 'Your first slide will appear here.' : 'Opens ready to set up.' }}</p>
          </aside>
        </div>
        <footer class="dialog-actions">
          <span class="dialog-actions-note">{{ footerNote }}</span>
          <button type="button" class="dialog-action dialog-action-quiet" :disabled="busy" @click="open = false">Cancel</button>
          <button type="submit" class="dialog-action dialog-action-primary" :disabled="busy">{{ busy ? 'Creating…' : info.create }}</button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global(.workspace-dialog-panel.new-channel-dialog) { width: min(860px, calc(100vw - 24px)); max-height: min(720px, calc(100dvh - 24px)); }
.new-channel-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 24px; align-items: start; }
.new-channel-fields { display: grid; gap: 16px; min-width: 0; }
.new-channel-kinds { display: flex; gap: 2px; padding: 3px; border: 1px solid var(--border-hair); border-radius: 10px; background: #0000002e; }
.new-channel-kinds > button { flex: 1 1 0; min-width: 0; display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 34px; padding: 6px 8px; border-radius: 7px; font-size: 12px; color: var(--text-muted); white-space: nowrap; }
.new-channel-kinds > button:hover:not(:disabled) { color: var(--text-primary); }
.new-channel-field { display: grid; gap: 7px; min-width: 0; margin: 0; padding: 0; border: 0; font-size: 12px; color: var(--text-muted); }
.new-channel-field > span, .new-channel-field > legend { display: flex; align-items: baseline; gap: 6px; padding: 0; margin-bottom: 0; font-size: 12px; color: var(--text-muted); }
.new-channel-field small { font-size: 10px; color: var(--text-subtle); }
.new-channel-field input { width: 100%; min-width: 0; height: 38px; padding: 0 12px; border: 1px solid var(--border-hair); border-radius: 9px; background: var(--surface-2); color: var(--text-primary); font-size: 13px; outline: none; transition: border-color .14s; }
.new-channel-field input::placeholder { color: var(--text-subtle); }
.new-channel-field input:focus-visible { border-color: color-mix(in srgb, var(--accent) 55%, transparent); }
.new-channel-starts legend { margin-bottom: 7px; }
.new-channel-start-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.new-channel-start-grid > button { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 10px; border: 1px solid var(--border-hair); border-radius: 10px; background: #ffffff04; text-align: left; color: var(--text-primary); transition: border-color .14s, background-color .14s; }
.new-channel-start-grid > button:hover:not(:disabled) { border-color: var(--border-glow); }
.new-channel-start-grid b { display: block; font-size: 12px; font-weight: 550; }
.new-channel-start-grid small { display: block; margin-top: 2px; font-size: 10px; color: var(--text-muted); }
.new-channel-start-icon { display: grid; place-items: center; flex: 0 0 30px; height: 30px; border-radius: 8px; background: #ffffff08; color: var(--text-muted); }
.new-channel-start-grid > button[aria-pressed="true"] .new-channel-start-icon { background: var(--accent-soft); color: var(--accent); }
.new-channel-preview { position: sticky; top: 0; display: grid; gap: 10px; min-width: 0; }
.new-channel-preview-heading { display: flex; justify-content: space-between; font-size: 11px; color: var(--text-muted); }
.new-channel-preview-heading small { font-size: 10px; color: var(--text-subtle); }
.new-channel-screen { position: relative; aspect-ratio: 16 / 9; overflow: hidden; border: 1px solid var(--border-hair); border-radius: 12px; background: #0b0d10; box-shadow: 0 12px 32px #00000040; }
.new-channel-placeholder { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center; color: var(--text-muted);
  background: radial-gradient(ellipse at 50% 0%, #ffffff0d, transparent 70%), repeating-linear-gradient(135deg, #ffffff03 0 12px, transparent 12px 24px); }
.new-channel-placeholder b { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; font-weight: 600; color: var(--text-primary); }
.new-channel-placeholder p { max-width: 300px; margin: 0; font-size: 11px; line-height: 1.6; }
.new-channel-preview-note { margin: 0; font-size: 11px; color: var(--text-subtle); }
@media (max-width: 720px) { .new-channel-body { grid-template-columns: 1fr; } .new-channel-preview { position: static; order: -1; } }
@media (pointer: coarse) { .new-channel-kinds > button, .new-channel-field input { min-height: 44px; } .new-channel-start-grid > button { min-height: 52px; } }
@media (prefers-reduced-motion: reduce) { .new-channel-field input, .new-channel-start-grid > button { transition: none; } }
</style>
