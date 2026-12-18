import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipCaptions, ClipFormat, ClipRecording, ClipTimeline, ClipTimelineItem, ClipTranscriptWord, ClipWorkspace } from '../../../shared/clips';
import { clipsApi } from '@/lib/clips';
import { applyCaptions, captionItem, captionTrack, fitCaptions, presetStyle, recordingsWithSpeech, timelineWords } from '@/lib/clip-captions';
import { analyzeSpeaker } from '@/lib/clip-reframe';
import { findItem } from '@/lib/clip-timeline';

interface Context {
  workspace: Ref<ClipWorkspace | null>;
  recording: Ref<ClipRecording | undefined>;
  timeline: () => ClipTimeline;
  format: () => ClipFormat;
  /** Wraps a timeline mutation as one undoable edit. */
  commit: (action: () => void) => void;
  canEdit: () => boolean;
  confirm: (title: string, description: string, confirmLabel: string) => Promise<boolean>;
}
const cancelled = (error: unknown) => (error as Error)?.name === 'AbortError';

/** Transcripts, captions and speaker framing for the clip editor. */
export function useClipIntelligence(context: Context) {
  const words = shallowRef(new Map<string, ClipTranscriptWord[]>());
  const loadingWords = new Set<string>();
  const requesting = ref(false);
  const framing = ref<{ itemId: string; progress: number } | null>(null);
  let framingController: AbortController | null = null;

  const status = (id: string) => context.workspace.value?.transcripts?.[id] ?? null;
  const speechRecordings = computed(() => recordingsWithSpeech(context.timeline()).map(id => ({ id, name: context.workspace.value?.recordings.find(item => item.id === id)?.name ?? 'Recording', status: status(id) })));
  const captionsReady = computed(() => speechRecordings.value.length > 0 && speechRecordings.value.every(item => words.value.has(item.id)));

  // A finished transcript's identity; it changes when a better transcript replaces it.
  const version = (id: string | undefined) => { const value = id ? status(id) : null; return value?.status === 'complete' ? value.transcribedAt ?? 'complete' : null; };
  const loadedVersions = new Map<string, string>();
  async function loadWords(id: string) {
    const current = version(id);
    if (!current || loadingWords.has(id) || loadedVersions.get(id) === current) return;
    loadingWords.add(id);
    try {
      const result = await clipsApi.transcript(id);
      if (result.transcript) { words.value = new Map(words.value).set(id, result.transcript.words); loadedVersions.set(id, current); }
    } catch { /* Retried on the next workspace refresh. */ } finally { loadingWords.delete(id); }
  }
  // Load finished transcripts for the open recording and any recording in the cut.
  watch(() => [context.recording.value?.id, ...speechRecordings.value.map(item => `${item.id}:${version(item.id)}`), version(context.recording.value?.id)], () => {
    const ids = new Set([context.recording.value?.id, ...speechRecordings.value.map(item => item.id)].filter((id): id is string => !!id));
    for (const id of ids) void loadWords(id);
  }, { immediate: true });

  async function transcribe(id: string, retry = false) {
    if (requesting.value) return;
    requesting.value = true;
    try {
      const next = await clipsApi.transcribe(id, retry);
      const workspace = context.workspace.value;
      if (workspace) workspace.transcripts = { ...(workspace.transcripts ?? {}), [id]: next };
    } catch (error) { toast.error((error as Error).message); } finally { requesting.value = false; }
  }

  async function generateCaptions(preset: string) {
    if (!context.canEdit()) return;
    const existing = captionItem(context.timeline());
    if (existing && !await context.confirm('Rebuild captions from speech?', 'Phrase edits are replaced with the transcript for the current cut. The caption style is kept.', 'Rebuild captions')) return;
    const style = existing?.captions?.style ?? presetStyle(preset, context.format());
    context.commit(() => {
      const item = applyCaptions(context.timeline(), context.format(), timelineWords(context.timeline(), words.value), style);
      if (!item) toast.info('No speech was found in this cut to caption.');
    });
  }
  function editCaptions(mutation: (captions: ClipCaptions, item: ClipTimelineItem) => void) {
    if (!context.canEdit()) return;
    const id = captionItem(context.timeline())?.id;
    context.commit(() => {
      const entry = id ? findItem(context.timeline(), id) : null;
      if (!entry?.item.captions || entry.track.locked) return;
      mutation(entry.item.captions, entry.item);
      entry.item.captions = fitCaptions(entry.item.captions, 0, entry.item.durationMs);
    });
  }
  function removeCaptions() {
    context.commit(() => { const track = captionTrack(context.timeline()); if (track && !track.locked) track.items = track.items.filter(item => !item.captions); });
  }

  async function frameSpeaker(id: string) {
    const entry = findItem(context.timeline(), id);
    if (!entry || entry.item.kind !== 'video' || !entry.item.source || framing.value || !context.canEdit()) return;
    const { item } = entry, controller = new AbortController(); framingController = controller;
    framing.value = { itemId: id, progress: 0 };
    try {
      const url = entry.item.source.kind === 'recording' ? clipsApi.media(entry.item.source.id) : clipsApi.asset(entry.item.source.id);
      const result = await analyzeSpeaker(url, [{ startMs: item.inMs, endMs: item.inMs + item.durationMs }], { format: context.format(), item, signal: controller.signal, onProgress: progress => { framing.value = { itemId: id, progress }; } });
      if (!result.found || !result.paths[0]?.length) { toast.info('No speaker was found in this clip. Drag the picture to frame it by hand.'); return; }
      context.commit(() => { const current = findItem(context.timeline(), id); if (current) current.item.reframe = { mode: 'speaker', keyframes: result.paths[0]! }; });
      toast.success('Speaker framing applied.');
    } catch (error) {
      if (!cancelled(error)) toast.error((error as Error).message);
    } finally { framing.value = null; framingController = null; }
  }
  function cancelFraming() { framingController?.abort(); }
  function clearFraming(id: string) { context.commit(() => { const entry = findItem(context.timeline(), id); if (entry) delete entry.item.reframe; }); }

  function dispose() { framingController?.abort(); }
  return { words, status, speechRecordings, captionsReady, requesting, transcribe, generateCaptions, editCaptions, removeCaptions, framing, frameSpeaker, cancelFraming, clearFraming, dispose };
}
