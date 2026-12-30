<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { FileText, HandHeart, Images, NotebookPen, Plus, Type, WandSparkles } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import MediaImagePicker from '@/components/media/MediaImagePicker.vue';
import SlideLook from '@/components/slide-editor/SlideLook.vue';
import SlideMediaChooser from '@/components/slide-editor/SlideMediaChooser.vue';
import SlideTextAreas from '@/components/slide-editor/SlideTextAreas.vue';
import SlideTextPanel from '@/components/slide-editor/SlideTextPanel.vue';
import SlideWords from '@/components/slide-editor/SlideWords.vue';
import PreviewSurface from './PreviewSurface.vue';
import { useConfirmation } from '@/composables/useConfirmation';
import { useSlideEditor, type SlideEditorProps } from '@/composables/useSlideEditor';
import { useWorkspaceNavigationGuard, workspaceNavigating } from '@/composables/useWorkspaceDock';
import { mediaAssetReference, type MediaLibraryAsset } from '@/lib/media-library';
import { computePrayerLabels } from '@/lib/prayers';
import { groupOptions } from '@/lib/presentation-groups';
import { hasWords, isMediaSlide, isPicture, slideKind } from '@/lib/slide-kinds';
import { useSlideText } from '@/composables/useSlideText';
import { useContentStore } from '@/stores/content';
import type { Item, ItemType } from '@/types';

/** Adds and edits a slide: what it says or shows on the left, how the audience sees it in the middle with
 * its look right below, its text settings on the right, and its place in the presentation next to Save. */
const props = defineProps<SlideEditorProps>();
const emit = defineEmits<{ 'update:open': [open: boolean]; save: [item: Item, everySlide: boolean] }>();
const editor = useSlideEditor(props), { draft, files, uploading, readingLength, busy, changed, mediaMissing } = editor;
const content = useContentStore(), { confirmAction } = useConfirmation();

const playlist = computed(() => content.playlists.find(p => p.id === props.playlistId));
const groups = computed(() => playlist.value ? groupOptions(playlist.value) : []);
// A new slide is numbered as it will be once added at the end.
const prayerLabel = computed(() => draft.value && playlist.value ? computePrayerLabels(props.creating ? [...playlist.value.items, draft.value] : playlist.value.items)[draft.value.id]?.display : undefined);
const media = computed(() => isMediaSlide(draft.value?.type)), kind = computed(() => draft.value ? slideKind(draft.value.type) : 'text');
const kinds = computed(() => {
  const list: { type: ItemType; label: string; icon: typeof Type }[] = [{ type: 'prayer', label: 'Prayer', icon: HandHeart }, { type: 'text', label: 'Text', icon: Type }, { type: 'image', label: 'Media', icon: Images }, { type: 'notes', label: 'Notes', icon: NotebookPen }];
  // Slides from an older Lumen keep their kind until someone changes it.
  if (!list.some(entry => entry.type === kind.value)) list.push({ type: kind.value, label: kind.value[0].toUpperCase() + kind.value.slice(1), icon: FileText });
  return list;
});
const words = computed(() => !!draft.value && hasWords(draft.value.type));
const { chosen: chosenText, tried: triedFont, target, shown, reset: resetText } = useSlideText(() => draft.value, () => prayerLabel.value), everySlide = ref(false);
const wordSlides = computed(() => (playlist.value?.items.filter(item => hasWords(item.type)).length ?? 0) + (props.creating ? 1 : 0));
watch(() => [props.open, props.item?.id], () => { resetText(); everySlide.value = false; });
const pickerOpen = ref(false), listening = ref(false), askForMedia = ref(false);
const mediaNotice = computed(() => askForMedia.value && mediaMissing.value ? `Choose an image or a video to ${props.creating ? 'add' : 'save'} this slide.` : undefined);
watch(() => [props.open, draft.value?.background?.src], () => { pickerOpen.value = listening.value = askForMedia.value = false; });
const saveLabel = computed(() => uploading.value ? 'Uploading…' : readingLength.value ? 'Reading video…' : props.creating ? 'Add slide' : everySlide.value ? 'Save all slides' : 'Save');

const discard = () => confirmAction({ title: 'Discard your changes?', description: props.creating ? 'This slide has not been added yet.' : 'Your changes to this slide are not saved yet.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger' });
useWorkspaceNavigationGuard(async () => {
  if (!props.open) return true;
  if (busy.value) return false;
  // A saved slide opens with these changes again; a new one has nowhere to wait.
  if (props.creating) return !changed.value || discard();
  editor.suspend();
  return true;
});
function setOpen(value: boolean) {
  if (!value && !workspaceNavigating.value) editor.forget();
  emit('update:open', value);
}
/** Escape or a click beside the window is easily an accident: with work in it, ask first. */
async function closeByAccident(event: Event) {
  if (event.defaultPrevented || !changed.value && !everySlide.value) return;
  event.preventDefault();
  if (await discard()) setOpen(false);
}
function focusFirst(event: Event) {
  const target = (event.target as HTMLElement | null)?.querySelector<HTMLElement>('[data-slide-focus]');
  // A finger would only get the on-screen keyboard in front of the slide.
  if (!target || window.matchMedia('(pointer: coarse)').matches) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
}
function save() {
  if (busy.value || !draft.value) return;
  if (mediaMissing.value) { askForMedia.value = true; return; }
  emit('save', draft.value, everySlide.value);
  editor.forget();
  emit('update:open', false);
}
async function matchVideoLength() {
  if (!await editor.readVideoLength()) toast.error('The length of this video could not be read.');
}
function chooseFromLibrary(asset: MediaLibraryAsset) {
  if (!props.open || asset.origin !== 'library' || asset.kind === 'audio') return;
  editor.chooseFile(mediaAssetReference(asset, true), asset.kind);
  void editor.loadFiles();
}
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogContent class="slide-editor-dialog" layout="structured" @open-auto-focus="focusFirst" @escape-key-down="closeByAccident" @interact-outside="closeByAccident">
      <DialogHeader class="dialog-heading">
        <DialogTitle>{{ creating ? 'New slide' : 'Edit slide' }}</DialogTitle>
        <DialogDescription class="sr-only">The preview shows what your audience will see. Nothing changes until you choose {{ creating ? 'Add slide' : 'Save' }}.</DialogDescription>
        <div v-if="draft" class="inspector-segmented slide-kinds" role="group" aria-label="Slide type"><button v-for="entry in kinds" :key="entry.type" type="button" :aria-pressed="kind === entry.type" @click="editor.changeKind(entry.type)"><component :is="entry.icon" :size="14" />{{ entry.label }}</button></div>
      </DialogHeader>

      <div v-if="draft" class="slide-editor-body" :class="{ 'is-media': media }">
        <section class="slide-editor-content" aria-label="Slide content">
          <SlideMediaChooser v-if="media" :files="files" :selected="draft.background?.src" :uploading="uploading" :notice="mediaNotice" :source="draft.document" @choose="editor.chooseFile($event)" @library="pickerOpen = true" @upload="editor.upload" />
          <SlideWords :item="draft" @change="editor.change" />
        </section>
        <!-- Pickers in here open over the words, so the preview shows every choice as it is tried. -->
        <div class="slide-editor-design" data-picker-side>
        <section class="slide-editor-look" aria-label="Slide look">
          <div class="slide-stage" role="group" aria-label="Audience preview"><div><PreviewSurface :item="shown ?? draft" :prayer-label="prayerLabel" :listen="listening"><SlideTextAreas v-if="words" :item="shown ?? draft" :prayer-label="prayerLabel" :target="target" @choose="chosenText = $event" /></PreviewSurface><p v-if="mediaMissing"><Images :size="22" />Choose an image or a video</p></div></div>
          <SlideLook :item="draft" :listening="listening" @change="editor.change" @background="editor.changeBackground" @preset="editor.choosePreset" @listen="listening = $event">
            <template #media="{ close }"><SlideMediaChooser :files="files" :selected="isPicture(draft.background) ? draft.background.src : undefined" :uploading="uploading" @choose="editor.chooseFile($event)" @library="close(); pickerOpen = true" @upload="editor.upload" /></template>
          </SlideLook>
        </section>
        <section v-if="words" class="slide-editor-text" aria-label="Slide text"><SlideTextPanel :item="draft" :target="target" :prayer-label="prayerLabel" @change="editor.change({ typography: $event })" @target="chosenText = $event" @preview="triedFont = $event" /></section>
        </div>
      </div>

      <footer v-if="draft" class="dialog-actions slide-editor-actions" data-slot="dialog-footer">
        <div class="slide-place">
          <label v-if="groups.length"><span>Group</span><select class="inspector-select" aria-label="Place in group" :value="draft.groupId ?? ''" @change="editor.change({ groupId: ($event.target as HTMLSelectElement).value || undefined })"><option value="">No group</option><option v-for="group in groups" :key="group.id" :value="group.id">{{ group.label }}</option></select></label>
          <label v-if="draft.type !== 'section'" title="In Auto, the next slide follows after this time. In Manual, you move on yourself."><span>Duration</span><span class="inspector-unit" data-field-group><input type="number" min="0" step="1" aria-label="Duration in seconds" :value="Math.round(draft.durationMs / 1000)" @input="editor.change({ durationMs: Math.max(0, Number(($event.target as HTMLInputElement).value) * 1000) })" /><i>s</i></span></label>
          <button v-if="draft.type === 'video' && isPicture(draft.background)" type="button" class="slide-link" title="Show this slide for as long as its video" :disabled="busy" @click="matchVideoLength"><WandSparkles :size="13" />Video length</button>
        </div>
        <label v-if="words && wordSlides > 1" class="slide-share"><span>Use text style on all {{ wordSlides }} slides</span><input v-model="everySlide" type="checkbox" role="switch" class="inspector-switch" /></label>
        <button type="button" class="dialog-action dialog-action-quiet" @click="setOpen(false)">Cancel</button>
        <button type="button" class="dialog-action dialog-action-primary" :disabled="busy" @click="save"><Plus v-if="creating && !busy" />{{ saveLabel }}</button>
      </footer>
    </DialogContent>
  </Dialog>
  <MediaImagePicker v-model:open="pickerOpen" :accepted-kinds="['image', 'video']" :selected-path="draft?.background?.src" @select="chooseFromLibrary" />
</template>
