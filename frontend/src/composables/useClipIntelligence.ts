import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipCaptions, ClipDraft, ClipFormat, ClipRecording, ClipShortCandidate, ClipShortsAnalysis, ClipTimeline, ClipTimelineItem, ClipTranscriptWord, ClipWorkspace } from '../../../shared/clips';
import { clipsApi } from '@/lib/clips';
import { applyCaptions, captionItem, captionTrack, fitCaptions, presetStyle, recordingsWithSpeech, timelineWords } from '@/lib/clip-captions';
import { analyzeSpeaker } from '@/lib/clip-reframe';
import { buildShort, type ShortCreateOptions } from '@/lib/clip-shorts';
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
  created: (drafts: ClipDraft[]) => void;
}
const cancelled = (error: unknown) => (error as Error)?.name === 'AbortError';

/** Transcripts, shorts, captions and speaker framing for the clip editor. */
export function useClipIntelligence(context: Context) {
  const words = shallowRef(new Map<string, ClipTranscriptWord[]>());
  const loadingWords = new Set<string>();
  const requesting = ref(false), analysing = ref(false), analysis = ref<ClipShortsAnalysis | null>(null);
  const building = ref<{ id: string; label: string; progress: number } | null>(null);
  const framing = ref<{ itemId: string; progress: number } | null>(null);
  let buildController: AbortController | null = null, framingController: AbortController | null = null, analysisFor = '';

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
  // The station discards suggestions made from a replaced transcript; show that.
  watch(() => version(context.recording.value?.id), (now, before) => { if (before && now && now !== before) { analysisFor = ''; void loadAnalysis(); } });

  async function transcribe(id: string, retry = false) {
    if (requesting.value) return;
    requesting.value = true;
    try {
      const next = await clipsApi.transcribe(id, retry);
      const workspace = context.workspace.value;
      if (workspace) workspace.transcripts = { ...(workspace.transcripts ?? {}), [id]: next };
    } catch (error) { toast.error((error as Error).message); } finally { requesting.value = false; }
  }

  async function loadAnalysis() {
    const id = context.recording.value?.id; if (!id || analysisFor === id) return;
    analysisFor = id; analysis.value = null;
    try { const result = await clipsApi.shorts(id); if (analysisFor === id) analysis.value = result.analysis; } catch { analysisFor = ''; }
  }
  async function analyse(focus: string) {
    const id = context.recording.value?.id; if (!id || analysing.value) return;
    analysing.value = true;
    try {
      const result = await clipsApi.findShorts(id, focus);
      if (context.recording.value?.id === id) { analysis.value = result; analysisFor = id; }
      toast.success(result.candidates.length ? `Found ${result.candidates.length} ${result.candidates.length === 1 ? 'moment' : 'moments'}.` : 'No strong moments found.');
    } catch (error) { toast.error((error as Error).message); } finally { analysing.value = false; }
  }

  async function createShorts(candidates: ClipShortCandidate[], options: ShortCreateOptions) {
    const recording = context.recording.value;
    if (!recording || building.value || !candidates.length) return;
    const source = words.value.get(recording.id) ?? [];
    const controller = new AbortController(); buildController = controller;
    const saved: ClipDraft[] = [];
    try {
      for (const [index, candidate] of candidates.entries()) {
        const prefix = candidates.length > 1 ? `${index + 1} of ${candidates.length} · ` : '';
        building.value = { id: candidate.id, label: `${prefix}Preparing`, progress: 0 };
        let framingPaths = null;
        if (options.framing && options.format !== '16:9') {
          try {
            const result = await analyzeSpeaker(clipsApi.media(recording.id), candidate.ranges, { format: options.format, signal: controller.signal,
              onProgress: progress => { building.value = { id: candidate.id, label: `${prefix}Finding the speaker`, progress: progress * .9 }; } });
            framingPaths = result.found ? result.paths : null;
            if (!result.found) toast.info(`No speaker was found in “${candidate.title}”. It is centred instead.`);
          } catch (error) {
            if (cancelled(error)) throw error;
            toast.info(`Speaker framing is unavailable (${(error as Error).message}). The short is centred instead.`);
          }
        }
        building.value = { id: candidate.id, label: `${prefix}Saving`, progress: .95 };
        const input = buildShort(candidate, recording, source, { format: options.format, captions: options.captions, hook: options.hook, framing: framingPaths });
        saved.push(await clipsApi.create(recording.id, input));
      }
      toast.success(saved.length === 1 ? 'Short ready to edit.' : `${saved.length} shorts saved to Drafts.`);
    } catch (error) {
      if (!cancelled(error)) toast.error((error as Error).message);
    } finally {
      building.value = null; buildController = null;
      if (saved.length) context.created(saved);
    }
  }
  function cancelBuild() { buildController?.abort(); }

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

  function dispose() { buildController?.abort(); framingController?.abort(); }
  return { words, status, speechRecordings, captionsReady, requesting, transcribe, analysis, analysing, loadAnalysis, analyse, building, createShorts, cancelBuild, generateCaptions, editCaptions, removeCaptions, framing, frameSpeaker, cancelFraming, clearFraming, dispose };
}
