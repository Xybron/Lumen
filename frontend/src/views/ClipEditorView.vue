<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Film, LockKeyhole, ScanLine, X } from 'lucide-vue-next';
import LoginGate from '@/components/shell/LoginGate.vue';
import { Notice } from '@/components/ui/notice';
import EditorHeader from '@/components/clips/EditorHeader.vue';
import EditorRail from '@/components/clips/EditorRail.vue';
import EditorMediaPanel from '@/components/clips/EditorMediaPanel.vue';
import EditorTextPanel from '@/components/clips/EditorTextPanel.vue';
import EditorCaptionsPanel from '@/components/clips/EditorCaptionsPanel.vue';
import EditorTranscriptPanel from '@/components/clips/EditorTranscriptPanel.vue';
import EditorAudioPanel from '@/components/clips/EditorAudioPanel.vue';
import EditorPreview from '@/components/clips/EditorPreview.vue';
import EditorTimeline from '@/components/clips/EditorTimeline.vue';
import EditorInspector from '@/components/clips/EditorInspector.vue';
import EditorExportDialog from '@/components/clips/EditorExportDialog.vue';
import { useClipEdits } from '@/composables/useClipEdits';
import { emptyDraft, useClipProject } from '@/composables/useClipProject';
import { useClipPlayback } from '@/composables/useClipPlayback';
import { useClipImport } from '@/composables/useClipImport';
import { useClipIntelligence } from '@/composables/useClipIntelligence';
import { useClipEditorKeys } from '@/composables/useClipEditorKeys';
import { useConfirmation } from '@/composables/useConfirmation';
import { useIdentityStore } from '@/stores/identity';
import { useLibraryNavigationStore } from '@/stores/library-navigation';
import { clipsApi } from '@/lib/clips';
import { captionItem } from '@/lib/clip-captions';
import { inspectorKind, type EditorPanel, type TextStyleId } from '@/lib/clip-editor';
import { endOf, findItem, MAX_TIMELINE_MS, timelineDuration } from '@/lib/clip-timeline';
import { transitionAtCut } from '@/lib/clip-transitions';
import { flushTypedField, vLocalFields } from '@/lib/local-fields';
import { refreshTimelinePreviews, setTimelinePreviewSession } from '@/lib/timeline-previews';
import type { ClipDestination } from '@/lib/clip-delivery';
import type { ClipExportOptions, ClipFormat, ClipSound, ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import '@/styles/clips.css';
import '@/styles/clip-editor.css';
import '@/styles/clip-transitions.css';
import '@/styles/clip-intelligence.css';
import '@/styles/shorts.css';

const route = useRoute(), router = useRouter(), identity = useIdentityStore(), navigation = useLibraryNavigationStore(), { confirmAction } = useConfirmation();
const FORMATS: ClipFormat[] = ['16:9', '9:16', '1:1'], PANELS: Record<EditorPanel, string> = { media: 'Media', transcript: 'Transcript', text: 'Text', captions: 'Captions', audio: 'Audio' };
const navigationKey = () => `${route.params.recordingId}:${route.query.draft ?? 'new'}`;
let shownKey = navigationKey();
const remembered = navigation.editor(shownKey);
const panel = ref<EditorPanel | null>(remembered?.panel ?? null), search = ref(remembered?.search ?? ''), mediaFilter = ref<'all' | 'video' | 'image'>(remembered?.mediaFilter ?? 'all'), timelineHeight = ref(remembered?.timelineHeight ?? 300);
const fields = reactive(emptyDraft()), selectedId = ref<string | null>(null), join = ref(false), zones = ref(false), exportOpen = ref(false), pendingInput = ref(false), uploadInput = ref<HTMLInputElement | null>(null);

// Built in this order: each piece reaches the later ones only once the editor is running.
const playback = useClipPlayback(() => timelineDuration(fields.timeline!));
const edits = useClipEdits({ fields, selectedId, recordingId: () => project.recordingId.value, editable: () => project.editable.value && !project.busy.value, currentMs: () => playback.currentMs.value, pause: playback.pause, seek: playback.seek, sourceDuration, changed: () => project.schedule(), transcript: id => intelligence.words.value.get(id) });
const importer = useClipImport({ editable: () => project.editable.value, generation: () => project.generation(), workspace: () => project.workspace.value, touched: () => project.touched(), imported: asset => { panel.value = asset.kind === 'audio' ? 'audio' : 'media'; } });
const project = useClipProject({
  fields, pendingInput, pause: playback.pause, flushInput, editing: () => edits.inGesture(), importing: () => importer.importing.value,
  onReset: () => { edits.resetHistory(); selectedId.value = null; join.value = false; playback.seek(0); exportOpen.value = false; },
  onLoaded: () => { if (route.query.play === '1' && !project.mediaReturn.value && typeof route.query.item !== 'string') void nextTick(playback.toggle); },
  onClear: () => { importer.cancel(); edits.resetHistory(); selectedId.value = null; exportOpen.value = false; search.value = ''; panel.value = null; mediaFilter.value = 'all'; },
  onRoute: restoreNavigation,
});
const intelligence = useClipIntelligence({
  workspace: project.workspace, recording: project.recording, timeline: () => fields.timeline!, format: () => fields.format, commit: edits.commit, canEdit: () => project.editable.value && !project.busy.value,
  confirm: (title, description, confirmLabel) => confirmAction({ title, description, confirmLabel, cancelLabel: 'Keep editing' }),
});
const { workspace, draft, recording, recordingId, drafts, loading, busy, error, saveError, refreshError, conflict, savedElsewhere, state, valid, mediaReturn } = project;
const { duration, selected, canEditItem, undoStack, redoStack } = edits, { currentMs, playing, muted, range } = playback;
const timeline = computed(() => fields.timeline!);
const canEdit = computed(() => project.editable.value && !busy.value);
const kind = computed(() => inspectorKind(timeline.value, selectedId.value, join.value));
const unavailable = computed(() => identity.ready && !loading.value && (project.loadFailed.value || recording.value?.status !== 'complete'));
// S splits the selected clip at the playhead, or else the main-track clip under it.
const splitTarget = computed(() => {
  const at = currentMs.value, inside = (item: ClipTimelineItem) => at > item.startMs && at < endOf(item), main = timeline.value.tracks[0];
  if (selected.value && !join.value && !selected.value.track.locked && inside(selected.value.item)) return selected.value.item.id;
  return main && !main.locked ? main.items.find(inside)?.id ?? null : null;
});
if (route.query.panel === 'shorts') void router.replace({ name: 'shorts-studio', params: { recordingId: recordingId.value }, query: mediaReturn.value ? { returnTo: mediaReturn.value } : {} });
watch(() => workspace.value?.liveProtected, (live, previous) => { if (previous === true && live === false) refreshTimelinePreviews(); });
watch(() => identity.isAuthenticated ? identity.me?.id ?? null : null, id => setTimelinePreviewSession(id), { immediate: true });

function source(item: ClipTimelineItem) { const ref = item.source; return ref?.kind === 'recording' ? workspace.value?.recordings.find(value => value.id === ref.id) : workspace.value?.assets?.find(value => value.id === ref?.id); }
function sourceDuration(item: ClipTimelineItem) { return item.kind === 'text' || item.kind === 'image' ? MAX_TIMELINE_MS : source(item)?.durationMs ?? MAX_TIMELINE_MS; }
const sourceUrl = (item: ClipTimelineItem) => item.source?.kind === 'recording' ? clipsApi.media(item.source.id) : item.source ? clipsApi.asset(item.source.id) : '';
const thumbnail = (item: ClipTimelineItem) => item.source?.kind === 'recording' ? clipsApi.poster(item.source.id) : item.kind === 'image' && item.source ? clipsApi.asset(item.source.id) : '';
function flushInput() { flushTypedField('.nle-inspector, .nle-project-menu'); pendingInput.value = false; }
function select(id: string | null, isJoin = false) { if (id !== selectedId.value || isJoin !== join.value) flushInput(); selectedId.value = id; join.value = !!id && isJoin; }
function seekTo(ms: number) { playback.pause(); playback.seek(ms); }
/** A slider or typed text shows at once and becomes one undo step when it settles. */
function live(patch: Partial<ClipTimelineItem>) { const id = selectedId.value; if (!id || !canEditItem.value) return; if (!edits.inGesture()) edits.beginGesture(); edits.rawPatch(id, patch); }
function split() { const id = splitTarget.value; if (id) { select(id); edits.split(); } }
function remove() { if (join.value) edits.setTransition(null); else edits.remove(); }
function nearestCut() {
  const cuts = timeline.value.tracks.flatMap(track => track.kind === 'video' && !track.locked ? track.items.filter(item => transitionAtCut(track, item.id).eligible) : []);
  const cut = cuts.sort((a, b) => Math.abs(a.startMs - currentMs.value) - Math.abs(b.startMs - currentMs.value))[0];
  if (cut) select(cut.id, true); else toast.info('Split a clip to make a cut first.');
}
function previewTransition() { const item = selected.value?.item, transition = item?.transitionIn; if (item && transition) playback.playSpan(Math.max(0, item.startMs - 250), Math.min(duration.value, item.startMs + transition.durationMs + 250)); }
function follow(on: boolean) { const id = selected.value?.item.id; if (id) void (on ? intelligence.frameSpeaker(id) : intelligence.clearFraming(id)); }
function setSound(patch: ClipSound) {
  edits.commit(() => {
    const sound: ClipSound = { ...timeline.value.sound, ...patch };
    for (const key of Object.keys(sound) as (keyof ClipSound)[]) if (!sound[key]) delete sound[key];
    if (Object.keys(sound).length) timeline.value.sound = sound; else delete timeline.value.sound;
  });
}
function setBackground(event: Event) { const value = (event.target as HTMLInputElement).value; edits.commit(() => { timeline.value.background = value; }); }
function focusText() { const input = document.querySelector<HTMLTextAreaElement>('.nle-inspector [data-text-input]'); input?.focus(); input?.select(); }
function addText(style: TextStyleId) { edits.addText(style); void nextTick(focusText); }
function editText(id: string) { select(id); void nextTick(focusText); }
async function generateCaptions(preset: string) { await intelligence.generateCaptions(preset); const item = captionItem(timeline.value); if (item) select(item.id); }
function removeCaptions() { intelligence.removeCaptions(); if (!selected.value) select(null); }
function editCaptionStyle(mutation: (value: ClipTimeline) => void) { edits.commit(() => mutation(timeline.value)); }
function editByText(change: (value: ClipTimeline) => boolean) { let changed = false; edits.commit(() => { changed = change(timeline.value); }); if (selectedId.value && !findItem(timeline.value, selectedId.value)) select(null); return changed; }
function rename(name: string) { edits.commit(() => { fields.name = name; }); }
function retrySave() { saveError.value = ''; void project.save(); }
function openExport() { flushInput(); playback.pause(); if (!busy.value && valid.value && canEdit.value) { error.value = ''; exportOpen.value = true; } }
async function exportClip(options: ClipExportOptions, destination: ClipDestination) { if (await project.exportDraft(options, destination)) exportOpen.value = false; }
function importFiles(event: Event) { const input = event.target as HTMLInputElement, files = Array.from(input.files ?? []); input.value = ''; void importer.importFiles(files); }

// Media links straight to one picture on the timeline: select it, then drop the link.
let resolving = false;
async function openMediaItem() {
  const id = typeof route.query.item === 'string' ? route.query.item : null;
  if (!id || resolving || loading.value || project.loadFailed.value || !identity.isAuthenticated || !recording.value || (typeof route.query.draft === 'string' && route.query.draft !== draft.value?.id)) return;
  resolving = true;
  try {
    playback.pause();
    const found = findItem(timeline.value, id);
    if (found) { select(id); playback.seek(found.item.startMs); } else toast.error('This timeline image no longer exists. Refresh its usage in Media.');
    const { item: _item, play: _play, ...query } = route.query;
    await router.replace({ path: route.path, query: { ...query, returnTo: mediaReturn.value ?? '/media' } });
  } finally { resolving = false; }
}
watch([() => route.query.item, () => route.query.draft, loading, () => draft.value?.id, () => identity.isAuthenticated], () => { void openMediaItem(); }, { immediate: true, flush: 'post' });

function saveNavigation() { navigation.saveEditor(shownKey, { panel: panel.value, search: search.value, mediaFilter: mediaFilter.value, timelineHeight: timelineHeight.value }, project.navigationToken()); }
function restoreNavigation() {
  const key = navigationKey(); if (key === shownKey) return;
  saveNavigation(); shownKey = key; const saved = navigation.editor(key);
  if (saved) { panel.value = saved.panel; search.value = saved.search; mediaFilter.value = saved.mediaFilter; timelineHeight.value = saved.timelineHeight; }
}
useClipEditorKeys({
  active: () => identity.isAuthenticated && !loading.value, save: () => { void project.save(); }, undo: edits.undo, redo: edits.redo, duplicate: edits.duplicate,
  toggle: playback.toggle, pause: playback.pause, step: ms => seekTo(currentMs.value + ms), seekTo: end => seekTo(end ? duration.value : 0),
  split, transition: nearestCut, remove, trim: edits.trimToPlayhead,
  escape: () => { if (selectedId.value) select(null); else if (panel.value) panel.value = null; else return false; return true; },
});
onBeforeUnmount(() => { intelligence.dispose(); saveNavigation(); });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <main v-else class="clips-app clips-editor nle-editor" data-testid="clip-editor">
    <EditorHeader :recording-id="recordingId" :recording-name="recording?.name ?? ''" :name="fields.name" :drafts="drafts" :current-id="draft?.id ?? null" :editable="canEdit" :busy="busy" :can-copy="valid && !loading"
      :original="recording ? clipsApi.original(recording.id) : null" :location="project.draftLocation" :back="mediaReturn ?? '/recordings'" :back-label="mediaReturn ? 'Back to Media' : 'Back to recordings'" :return-to="mediaReturn"
      :can-undo="canEdit && undoStack.length > 0" :can-redo="canEdit && redoStack.length > 0" :state="state" :can-export="canEdit && valid" @undo="edits.undo" @redo="edits.redo" @rename="rename" @copy="project.save(true)" @create="project.newProject" @export="openExport" />
    <div v-if="unavailable" class="clips-empty"><Film :size="30" /><h2>Recording unavailable</h2><p>{{ error || 'This recording is still being prepared. You can edit it once it is complete.' }}</p><div class="clips-empty-actions"><button class="clip-button" @click="project.load">Try again</button><RouterLink to="/recordings" class="clip-button">Recordings</RouterLink></div></div>
    <div v-else class="nle-workspace">
      <p v-if="loading || !identity.ready" class="nle-notice" role="status">Loading project…</p>
      <div v-if="refreshError" class="nle-notice" role="status"><span>{{ refreshError }}</span><button class="clip-link" @click="project.refresh">Try again</button></div>
      <Notice v-if="conflict" class="nle-notice nle-error" message="This project changed in another window. Your edits are still here."><template #actions><button type="button" @click="project.reloadDraft">Reload</button><button type="button" :disabled="busy" @click="project.save(true)">Save a copy</button></template></Notice>
      <Notice v-else-if="saveError" class="nle-notice nle-error" :message="`Not saved: ${saveError}`"><template #actions><button type="button" @click="retrySave">Try again</button></template></Notice>
      <Notice v-else-if="error" class="nle-notice nle-error" :message="error"><template #actions><button type="button" @click="error = ''">Dismiss</button></template></Notice>
      <div v-else-if="savedElsewhere" class="nle-notice"><span>A newer version was saved in another window.</span><button class="clip-link" @click="project.reloadDraft">Review</button></div>
      <div v-if="draft && !draft.canEdit" class="nle-notice"><LockKeyhole :size="13" /><span>{{ draft.ownerName }} owns this project.</span><button class="clip-link" :disabled="busy" @click="project.save(true)">Make a copy</button></div>
      <div class="nle-body" :class="{ 'has-panel': panel, 'has-inspector': kind && selected }">
        <EditorRail :panel="panel" @toggle="value => panel = panel === value ? null : value" />
        <aside v-if="panel" class="nle-bin" :aria-label="PANELS[panel]">
          <header class="nle-heading"><h2>{{ PANELS[panel] }}</h2><button class="clip-icon-button" aria-label="Close panel" @click="panel = null"><X :size="14" /></button></header>
          <EditorMediaPanel v-if="panel === 'media'" v-model:search="search" v-model:filter="mediaFilter" :workspace="workspace" :disabled="!canEdit" :importing="importer.importing.value" :progress="importer.progress.value" @add="edits.addSource" @import="uploadInput?.click()" />
          <EditorTranscriptPanel v-else-if="panel === 'transcript'" :timeline="timeline" :format="fields.format" :current="currentMs" :playing="playing" :disabled="!canEdit" :recordings="intelligence.speechRecordings.value" :requesting="intelligence.requesting.value"
            :transcript="id => intelligence.words.value.get(id)" :source-duration="sourceDuration" :apply="editByText" @seek="seekTo" @pause="playback.pause" @select="select" @transcribe="intelligence.transcribe" />
          <EditorTextPanel v-else-if="panel === 'text'" :disabled="!canEdit" @add="addText" />
          <EditorCaptionsPanel v-else-if="panel === 'captions'" :timeline="timeline" :current="currentMs" :disabled="!canEdit" :recordings="intelligence.speechRecordings.value" :ready="intelligence.captionsReady.value" :requesting="intelligence.requesting.value" @generate="generateCaptions" @transcribe="intelligence.transcribe" @edit="intelligence.editCaptions" @seek="seekTo" @remove="removeCaptions" />
          <EditorAudioPanel v-else :workspace="workspace" :sound="timeline.sound" :disabled="!canEdit" :importing="importer.importing.value" :progress="importer.progress.value" @sound="setSound" @add="media => edits.addSource(media)" @import="uploadInput?.click()" />
        </aside>
        <section class="nle-centre">
          <div class="nle-stagebar">
            <div class="short-segments" role="group" aria-label="Frame format"><button v-for="option in FORMATS" :key="option" type="button" :aria-pressed="fields.format === option" :aria-label="`Frame format ${option}`" :disabled="!canEdit" @click="edits.setFormat(option)">{{ option }}</button></div>
            <div class="nle-stagebar-tools">
              <button class="clip-icon-button" :aria-pressed="zones" aria-label="Show safe zones" title="Where social apps cover the picture" @click="zones = !zones"><ScanLine :size="15" /></button>
              <label class="nle-colour" title="Background colour"><input type="color" :value="timeline.background" aria-label="Background colour" :disabled="!canEdit" @change="setBackground" /></label>
            </div>
          </div>
          <EditorPreview :timeline="timeline" :format="fields.format" :current="currentMs" :playing="playing" :muted="muted" :selected-id="join ? null : selectedId" :disabled="!canEdit" :zones="zones" :source-url="sourceUrl"
            @select="id => select(id)" @begin="edits.beginGesture" @end="edits.endGesture" @patch="edits.rawPatch" @nudge="edits.nudge" @text="editText" @error="message => { if (!error) error = message; }" />
        </section>
        <EditorTimeline :timeline="timeline" :current="currentMs" :duration="duration" :selected-id="selectedId" :join="join" :can-split="!!splitTarget" :playing="playing" :muted="muted" :disabled="!canEdit" :thumbnail="thumbnail" :height="timelineHeight"
          :magnet="edits.magnet.value" @magnet="edits.setMagnet" @seek="seekTo" @select="id => select(id)" @move="edits.moveItem" @trim="edits.trimItem" @begin="edits.beginGesture" @end="edits.endGesture" @track="edits.trackPatch" @split="split" @remove="remove" @duplicate="edits.duplicate"
          @add-track="edits.addTrack" @height="timelineHeight = $event" @transition="id => select(id, true)" @play="playback.toggle" @mute="muted = !muted" />
        <EditorInspector v-if="kind && selected" v-local-fields="`${draft?.id}:${selectedId}`" :timeline="timeline" :format="fields.format" :item="selected.item" :track="selected.track" :kind="kind" :disabled="!canEditItem" :framing="intelligence.framing.value" :previewing="playing && !!range"
          @input.capture="pendingInput = true" @change.capture="pendingInput = false" @close="select(null)" @patch="edits.patch" @live="live" @settle="edits.endGesture" @order="edits.changeTrackOrder" @follow="follow" @cancel="intelligence.cancelFraming"
          @transition="edits.setTransition" @transition-all="edits.setAllTransitions" @preview="previewTransition" @edit="editCaptionStyle" />
      </div>
    </div>
    <input ref="uploadInput" type="file" accept="video/*,image/*,audio/*" multiple hidden aria-label="Import media files" @change="importFiles" />
    <EditorExportDialog v-model:open="exportOpen" :name="fields.name" :format="fields.format" :duration="duration" :wait-message="workspace?.blockReason" :disabled="busy" :error="error" @export="exportClip" />
  </main>
</template>
