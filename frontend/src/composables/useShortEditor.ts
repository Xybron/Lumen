import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { ClipDraft, ClipShortCandidate, ClipShortInfo, ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import { captionItem } from '@/lib/clip-captions';
import { HOOK_NAME } from '@/lib/clip-shorts';
import { timelineDuration } from '@/lib/clip-timeline';
import { useShortsStudio } from '@/composables/useShortsStudio';
import type { TextSelection } from '@/lib/transcript-view';

export type ShortSelection = { kind: 'captions' } | { kind: 'hook' } | { kind: 'scripture'; id: string } | ({ kind: 'text' } & TextSelection) | null;
export type ShortMutation = (timeline: ClipTimeline, short: ClipShortInfo, draft: ClipDraft) => void;
const UNDO_LIMIT = 100;

/**
 * One short being edited: made the first time it is opened, then every change
 * is undoable and saved automatically.
 */
export function useShortEditor(recordingId: Ref<string>, shortId: Ref<string>) {
  const studio = useShortsStudio(recordingId);
  const candidate = computed(() => studio.candidates.value.find(value => value.id === shortId.value) ?? null);
  const draft = computed(() => studio.drafts.value.get(shortId.value) ?? null);
  const timeline = computed(() => draft.value?.timeline ?? null);
  // A newer analysis can drop the suggestion; its saved short still carries what export needs.
  const source = computed<ClipShortCandidate | null>(() => candidate.value ?? (draft.value?.short ? { id: draft.value.short.candidateId, kind: 'moment', title: draft.value.short.title, hook: draft.value.short.hook,
    caption: draft.value.short.caption, hashtags: draft.value.short.hashtags, score: 0, reason: '', excerpt: '', durationMs: timeline.value ? timelineDuration(timeline.value) : 0, ranges: [] } : null));
  const captions = computed<ClipTimelineItem | null>(() => timeline.value ? captionItem(timeline.value) : null);
  const hook = computed(() => timeline.value?.tracks.flatMap(track => track.items).find(item => item.kind === 'text' && item.name === HOOK_NAME) ?? null);
  const selection = ref<ShortSelection>(null), preparing = ref<number | null>(null), problem = ref('');
  const undoStack = ref<string[]>([]), redoStack = ref<string[]>([]);
  let controller: AbortController | null = null, gesture: string | null = null;

  // Opening a suggestion makes its short, with speaker framing, the first time.
  watch(() => [studio.loading.value, !!studio.words.value, candidate.value?.id, !!draft.value] as const, async ([loading, words, id, made]) => {
    if (loading || !words || !id || made || preparing.value !== null || problem.value) return;
    const current = controller = new AbortController(); preparing.value = 0;
    try { await studio.ensureDraft(candidate.value!, current.signal, fraction => { preparing.value = fraction; }); }
    catch (cause) { if ((cause as Error)?.name !== 'AbortError') problem.value = (cause as Error).message || 'This short could not be made.'; }
    finally { if (controller === current) preparing.value = null; }
  }, { immediate: true });
  const missing = computed(() => !studio.loading.value && !studio.error.value && !draft.value && !candidate.value && preparing.value === null);

  const snapshot = () => JSON.stringify({ timeline: draft.value?.timeline, short: draft.value?.short, name: draft.value?.name });
  function record(before: string) {
    if (before === snapshot() || !draft.value) return;
    undoStack.value = [...undoStack.value.slice(1 - UNDO_LIMIT), before]; redoStack.value = [];
    studio.queueSave(draft.value.id);
  }
  /** Applies one change; inside a gesture, the whole gesture is one undo step. */
  function edit(mutation: ShortMutation) {
    const value = draft.value; if (!value?.timeline || !value.short || !value.canEdit) return;
    const before = gesture ?? snapshot();
    mutation(value.timeline, value.short, value);
    if (gesture === null) record(before);
  }
  function beginGesture() { gesture = snapshot(); }
  function endGesture() { const before = gesture; gesture = null; if (before) record(before); }
  function restore(from: Ref<string[]>, to: Ref<string[]>) {
    const value = draft.value, state = from.value[from.value.length - 1]; if (!value || !state) return;
    from.value = from.value.slice(0, -1); to.value = [...to.value, snapshot()];
    const parsed = JSON.parse(state) as { timeline: ClipTimeline; short: ClipShortInfo; name: string };
    value.timeline = parsed.timeline; value.short = parsed.short; value.name = parsed.name;
    // Words are chosen by their place in the transcript, which an undo can move.
    const chosen = selection.value;
    if (chosen?.kind === 'text' || (chosen?.kind === 'scripture' && !parsed.timeline.tracks.some(track => track.items.some(item => item.id === chosen.id)))) selection.value = null;
    studio.queueSave(value.id);
  }
  const undo = () => restore(undoStack, redoStack), redo = () => restore(redoStack, undoStack);
  onScopeDispose(() => controller?.abort());
  return { studio, candidate, source, draft, timeline, captions, hook, selection, preparing, problem, missing, edit, beginGesture, endGesture, undo, redo, canUndo: computed(() => undoStack.value.length > 0), canRedo: computed(() => redoStack.value.length > 0) };
}
