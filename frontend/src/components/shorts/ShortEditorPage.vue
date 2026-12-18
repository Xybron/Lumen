<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef } from 'vue';
import { onBeforeRouteLeave, useRoute } from 'vue-router';
import { ArrowLeft, Check, Download, Film, Pause, Play, Redo2, ScanLine, SquareArrowOutUpRight, Undo2 } from 'lucide-vue-next';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import ShortStage from './ShortStage.vue';
import ShortTranscript from './ShortTranscript.vue';
import ShortInspector from './ShortInspector.vue';
import ShortSeekBar from './ShortSeekBar.vue';
import ShortVerseLane from './ShortVerseLane.vue';
import ShortPoster from './ShortPoster.vue';
import ShortsExportDialog, { type ShortExportRow } from './ShortsExportDialog.vue';
import { useShortEditor } from '@/composables/useShortEditor';
import { useShortPlayer } from '@/composables/useShortPlayer';
import { useShortsExport } from '@/composables/useShortsExport';
import { useTextEditing } from '@/composables/useTextEditing';
import { useScriptureCards } from '@/composables/useScriptureCards';
import type { TextSelection } from '@/lib/transcript-view';
import type { ClipTimeline } from '../../../../shared/clips';
import { clipsApi } from '@/lib/clips';
import { framedPositionX } from '@/lib/clip-reframe';
import { moveItem } from '@/lib/short-edits';
import { mediaReturnPath } from '@/lib/media-navigation';
import { mediaDuration } from '@/lib/media-library';
import { editableKeyboardTarget, hasKeyboardPopup, interactiveKeyboardTarget, isPrimaryKey } from '@/lib/keyboard-scope';
import { keys as keyLabel } from '@/lib/platform-keys';
import { loadCaptionFonts } from '@/lib/caption-fonts';

const props = defineProps<{ recordingId: string; shortId: string }>();
const route = useRoute(), returnTo = computed(() => mediaReturnPath(route.query));
const editor = useShortEditor(toRef(props, 'recordingId'), toRef(props, 'shortId')), studio = editor.studio;
const videoReady = ref(false), zones = ref(false), exportOpen = ref(false);
const player = useShortPlayer(() => editor.timeline.value);
const exporter = useShortsExport(studio.ensureDraft);
const editable = computed(() => !!editor.draft.value?.canEdit);
const unavailable = computed(() => studio.error.value || editor.problem.value || (editor.missing.value ? 'This suggestion is no longer available. Find it again in the Shorts studio.' : ''));
const info = computed(() => editor.draft.value?.short);
const clip = computed(() => player.clipAt(player.atMs.value));
const position = computed(() => clip.value ? framedPositionX(clip.value, '9:16', 16 / 9, player.atMs.value) : .5);
const startPosition = computed(() => player.clips.value[0] ? framedPositionX(player.clips.value[0], '9:16', 16 / 9, 0) : .5);
const from = computed(() => [editor.timeline.value?.tracks[0]?.items[0] ? `From ${mediaDuration(editor.timeline.value.tracks[0].items[0].inMs)}` : '', studio.recording.value?.name].filter(Boolean).join(' · '));
const studioRoute = computed(() => ({ name: 'shorts-studio', params: { recordingId: props.recordingId }, query: returnTo.value ? { returnTo: returnTo.value } : {} }));
const fullEditor = computed(() => ({ name: 'clip-editor', params: { recordingId: props.recordingId }, query: { draft: editor.draft.value?.id, ...(returnTo.value ? { returnTo: returnTo.value } : {}) } }));
const rows = computed<ShortExportRow[]>(() => editor.source.value && info.value ? [{ id: editor.source.value.id, title: info.value.title, durationMs: player.duration.value, caption: info.value.caption, hashtags: info.value.hashtags, posterMs: (player.clips.value[0]?.inMs ?? 0) + 1500, position: player.clips.value[0] ? framedPositionX(player.clips.value[0], '9:16', 16 / 9, 1500) : .5 }] : []);

// Edit by text: words chosen in the transcript can be cut or put back, and long pauses taken out.
const words = computed<TextSelection | null>({
  get: () => editor.selection.value?.kind === 'text' ? editor.selection.value : null,
  set: value => { if (value) editor.selection.value = { kind: 'text', ...value }; else if (editor.selection.value?.kind === 'text') editor.selection.value = null; },
});
const apply = (change: (timeline: ClipTimeline) => boolean) => { let changed = false; editor.edit(timeline => { changed = change(timeline); }); return changed; };
const text = useTextEditing({
  timeline: () => editor.timeline.value, selection: words, apply,
  transcript: id => id === props.recordingId ? studio.words.value ?? undefined : undefined,
  sourceDuration: () => studio.recording.value?.status === 'complete' ? studio.recording.value.durationMs : Number.MAX_SAFE_INTEGER,
  at: () => player.atMs.value, seek: ms => player.seek(ms), pause: () => player.pause(),
});
// Verses the speaker quotes, offered as cards.
const verses = useScriptureCards({
  timeline: () => editor.timeline.value, recordings: () => studio.words.value ? [props.recordingId] : [], format: () => '9:16', apply,
  select: id => { editor.selection.value = { kind: 'scripture', id }; }, seek: ms => player.seek(ms),
});
const suggestions = computed(() => [...verses.suggestions.value, ...text.suggestions.value]);
const cardId = computed(() => editor.selection.value?.kind === 'scripture' ? editor.selection.value.id : null);
// Typing fields keep their keys; the picture's boxes, the timeline and the transcript's words still answer to Space, Delete and undo.
const typing = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])', ours = '.short-box, .short-seek, .transcript-word';
function keydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null, control = target?.closest(interactiveKeyboardTarget);
  if (hasKeyboardPopup() || exportOpen.value || target?.closest(typing) || (control?.closest(editableKeyboardTarget) && !control.matches(ours))) return;
  if (isPrimaryKey(event, 'z', true)) { event.preventDefault(); if (event.shiftKey) editor.redo(); else editor.undo(); return; }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.code === 'Space' && (!control || control.matches(ours))) { event.preventDefault(); player.toggle(); }
  else if (event.key === 'Escape' && editor.selection.value) { event.preventDefault(); editor.selection.value = null; }
  else if ((event.key === 'Backspace' || event.key === 'Delete') && words.value && editable.value) { event.preventDefault(); text.cut(); }
  else if ((event.key === 'Backspace' || event.key === 'Delete') && cardId.value && editable.value) { event.preventDefault(); verses.remove(cardId.value); editor.selection.value = null; }
}
onMounted(() => { void loadCaptionFonts(); document.addEventListener('keydown', keydown); });
// The next page reads the short from the station, so its last change is saved first.
onBeforeRouteLeave(async () => { player.pause(); const id = editor.draft.value?.id; if (id) await studio.flush(id); });
onBeforeUnmount(() => document.removeEventListener('keydown', keydown));
</script>

<template>
  <main class="clips-app short-editor" data-testid="short-editor">
    <WorkspaceHeader>
      <div class="clips-header-location">
        <RouterLink :to="studioRoute" class="clip-button clip-button-quiet"><ArrowLeft :size="15" />Shorts</RouterLink>
        <span class="shorts-recording"><strong :title="info?.title">{{ info?.title ?? editor.candidate.value?.title ?? 'Short' }}</strong><small v-if="from">{{ from }}</small></span>
      </div>
      <div v-if="!unavailable" class="clips-header-actions">
        <button class="clip-icon-button" :aria-label="`Undo (${keyLabel('mod+z')})`" :title="`Undo · ${keyLabel('mod+z')}`" :disabled="!editor.canUndo.value" @click="editor.undo()"><Undo2 :size="15" /></button>
        <button class="clip-icon-button" :aria-label="`Redo (${keyLabel('mod+shift+z')})`" :title="`Redo · ${keyLabel('mod+shift+z')}`" :disabled="!editor.canRedo.value" @click="editor.redo()"><Redo2 :size="15" /></button>
        <span v-if="editor.draft.value" class="shorts-saved" role="status"><SkeletonIndicator v-if="studio.pendingSaves.value" /><Check v-else :size="14" />{{ studio.pendingSaves.value ? 'Saving' : 'Saved' }}</span>
        <RouterLink v-if="editor.draft.value" :to="fullEditor" class="clip-icon-button" aria-label="Open in the full editor" title="Open in the full editor"><SquareArrowOutUpRight :size="15" /></RouterLink>
        <button class="clip-button clip-button-primary" data-testid="short-export" :disabled="!editor.draft.value" @click="exportOpen = true"><Download :size="14" />Export</button>
      </div>
    </WorkspaceHeader>
    <div v-if="unavailable" class="clips-empty"><Film :size="30" /><h2>Short unavailable</h2><p>{{ unavailable }}</p><div class="clips-empty-actions"><RouterLink :to="studioRoute" class="clip-button">Back to Shorts</RouterLink></div></div>
    <div v-else-if="!editor.timeline.value" class="short-preparing" role="status">
      <SkeletonIndicator /><strong>{{ editor.preparing.value !== null ? 'Finding the speaker' : 'Opening the short' }}</strong>
      <span v-if="editor.preparing.value !== null" class="shorts-progress"><i :style="{ width: `${Math.max(4, editor.preparing.value * 100)}%` }" /></span>
    </div>
    <div v-else class="short-workspace">
      <ShortTranscript :passages="text.passages.value" :links="text.links.value" :selection="words" :at-ms="player.atMs.value" :playing="player.playing.value" :pauses="text.pauses.value.length" :disabled="!editable"
        @pick="text.pick" @pause="text.togglePause" />
      <section class="short-center" aria-label="Preview">
        <div class="short-stage-wrap">
          <ShortStage :timeline="editor.timeline.value" :at-ms="player.atMs.value" :selection="editor.selection.value" :zones="zones" :editable="editable"
            @select="value => editor.selection.value = value" @begin="editor.beginGesture" @move="(id, x, y) => editor.edit(timeline => moveItem(timeline, id, x, y))" @end="editor.endGesture">
            <ShortPoster v-if="!videoReady && player.clips.value[0]" :recording-id="recordingId" :at-ms="player.clips.value[0].inMs" :position="startPosition" />
            <video v-for="index in [0, 1]" :key="index" :ref="element => player.bind(index, element)" class="short-stage-video" :class="{ shown: videoReady && player.front.value === index }" :src="clipsApi.media(recordingId)"
              playsinline preload="auto" :style="{ objectPosition: `${position * 100}% 50%` }" @loadedmetadata="player.seek(player.atMs.value)" @seeked="videoReady = true" @playing="videoReady = true" />
          </ShortStage>
          <button type="button" class="clip-icon-button short-zones-toggle" :aria-pressed="zones" aria-label="Safe zones" title="Show where TikTok, Reels and Shorts cover the picture" @click="zones = !zones"><ScanLine :size="15" /></button>
        </div>
        <div class="short-transport">
          <button type="button" class="short-play-button" :aria-label="player.playing.value ? 'Pause' : 'Play'" @click="player.toggle()"><Pause v-if="player.playing.value" :size="16" fill="currentColor" /><Play v-else :size="16" fill="currentColor" /></button>
          <span class="short-time">{{ mediaDuration(player.atMs.value) }} <span>/ {{ mediaDuration(player.duration.value) }}</span></span>
        </div>
        <ShortVerseLane :duration="player.duration.value" :cards="verses.cards.value" :pending="verses.pending.value" :selected-id="cardId" :disabled="!editable"
          @pick="card => { editor.selection.value = { kind: 'scripture', id: card.id }; player.seek(card.startMs); }" @add="verses.add" />
        <ShortSeekBar :at-ms="player.atMs.value" :duration="player.duration.value" :passages="player.clips.value" :captions="editor.captions.value" :pauses="text.pauses.value" @seek="player.seek" />
      </section>
      <ShortInspector :selection="editor.selection.value" :timeline="editor.timeline.value" :info="info" :captions="editor.captions.value" :hook="editor.hook.value" :disabled="!editable"
        :summary="text.summary.value" :links="text.links.value" :suggestions="suggestions" @edit="editor.edit" @close="editor.selection.value = null" @cut="text.toggle" />
    </div>
    <ShortsExportDialog v-model:open="exportOpen" :recording-id="recordingId" :shorts="rows" :exporter="exporter" @start="folder => { if (editor.source.value) void exporter.start([editor.source.value], folder); }" />
  </main>
</template>
