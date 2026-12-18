import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipDraft, ClipDraftInput, ClipReframeKeyframe, ClipShortCandidate, ClipShortsAnalysis, ClipTranscriptWord, ClipWorkspace } from '../../../shared/clips';
import { clipsApi, ClipsRequestError } from '@/lib/clips';
import { analyzeSpeaker } from '@/lib/clip-reframe';
import { buildShort, trimRanges } from '@/lib/clip-shorts';
import { useShortStyle } from '@/composables/useShortStyle';

const cancelled = (error: unknown) => (error as Error)?.name === 'AbortError';
export const draftInput = (draft: ClipDraft): ClipDraftInput => ({
  name: draft.name, inMs: draft.inMs, outMs: draft.outMs, format: draft.format, fit: draft.fit, positionX: draft.positionX, positionY: draft.positionY,
  ...(draft.timeline ? { timeline: draft.timeline } : {}), ...(draft.short ? { short: draft.short } : {}),
});

/** One recording's suggested shorts, their shared look and the shorts made from them. */
export function useShortsStudio(recordingId: Ref<string>) {
  const workspace = ref<ClipWorkspace | null>(null), loading = ref(true), error = ref('');
  const analysis = ref<ClipShortsAnalysis | null>(null), words = shallowRef<ClipTranscriptWord[] | null>(null);
  const finding = ref(false), requesting = ref(false);
  const creating = new Map<string, Promise<ClipDraft>>(), dirty = new Set<string>(), saves = new Map<string, Promise<void>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>(), pendingSaves = ref(0);
  let run = 0, wordsFor = '', refreshing = false;

  const recording = computed(() => workspace.value?.recordings.find(item => item.id === recordingId.value));
  const durationMs = computed(() => recording.value?.status === 'complete' ? recording.value.durationMs : 0);
  const status = computed(() => workspace.value?.transcripts?.[recordingId.value] ?? null);
  const transcribed = computed(() => status.value?.status === 'complete');
  const candidates = computed(() => analysis.value?.candidates ?? []);
  /** The newest short this person can edit for each suggestion. */
  const drafts = computed(() => {
    const map = new Map<string, ClipDraft>();
    for (const draft of workspace.value?.drafts ?? []) if (draft.recordingId === recordingId.value && draft.short && draft.canEdit && !map.has(draft.short.candidateId)) map.set(draft.short.candidateId, draft);
    return map;
  });
  const { style, setStyle } = useShortStyle(apply => { for (const draft of drafts.value.values()) if (apply(draft)) queueSave(draft.id); });
  // Suggestions without a short are built on the fly, so every card shows the shared look.
  const built = computed(() => {
    const transcript = words.value, id = recordingId.value, length = durationMs.value, value = style.value;
    if (!transcript || !length) return new Map<string, ClipDraftInput>();
    return new Map(candidates.value.map(candidate => [candidate.id, buildShort(candidate, { id, durationMs: length }, transcript, { format: '9:16', style: value, framing: null })]));
  });
  const previews = computed(() => new Map(candidates.value.flatMap(candidate => {
    const value = drafts.value.get(candidate.id) ?? built.value.get(candidate.id);
    return value ? [[candidate.id, value] as const] : [];
  })));
  const trimmed = (candidate: ClipShortCandidate) => !drafts.value.has(candidate.id) && !!words.value && trimRanges(candidate.ranges, words.value, style.value.maxSeconds * 1000).trimmed;

  async function loadWords() {
    const version = transcribed.value ? status.value?.transcribedAt ?? 'complete' : '';
    if (!version || wordsFor === `${recordingId.value}:${version}`) return;
    const result = await clipsApi.transcript(recordingId.value);
    if (result.transcript) { words.value = result.transcript.words; wordsFor = `${recordingId.value}:${version}`; }
  }
  async function load() {
    const token = ++run; loading.value = true; error.value = ''; words.value = null; wordsFor = ''; analysis.value = null;
    try {
      const [next, shorts] = await Promise.all([clipsApi.workspace(), clipsApi.shorts(recordingId.value)]);
      if (token !== run) return;
      workspace.value = next; analysis.value = shorts.analysis;
      if (!recording.value) { error.value = 'This recording is no longer on this station.'; return; }
      await loadWords();
      // Opening the studio is the request: find moments as soon as there is a transcript.
      if (token === run && transcribed.value && !analysis.value) void find();
    } catch (cause) { if (token === run) error.value = (cause as Error).message; }
    finally { if (token === run) loading.value = false; }
  }
  async function refresh() {
    if (refreshing || loading.value) return; refreshing = true;
    const token = run, before = status.value?.transcribedAt;
    try {
      const next = await clipsApi.workspace(); if (token !== run) return;
      // A short with a change still being saved keeps the local version.
      const local = new Map((workspace.value?.drafts ?? []).map(draft => [draft.id, draft]));
      next.drafts = next.drafts.map(draft => dirty.has(draft.id) ? local.get(draft.id) ?? draft : draft);
      workspace.value = next;
      if (transcribed.value && status.value?.transcribedAt !== before) {
        await loadWords();
        const shorts = await clipsApi.shorts(recordingId.value);
        if (token === run) { analysis.value = shorts.analysis; if (!shorts.analysis) void find(); }
      }
    } catch { /* The page keeps what it has and tries again. */ } finally { refreshing = false; }
  }
  async function transcribe(retry: boolean) {
    if (requesting.value) return; requesting.value = true;
    try {
      const next = await clipsApi.transcribe(recordingId.value, retry);
      if (workspace.value) workspace.value.transcripts = { ...(workspace.value.transcripts ?? {}), [recordingId.value]: next };
    } catch (cause) { toast.error((cause as Error).message); } finally { requesting.value = false; }
  }
  /** Finds moments; with earlier results, adds new ones to them. */
  async function find(focus = '') {
    if (finding.value || !transcribed.value) return;
    const id = recordingId.value, known = new Set(candidates.value.map(candidate => candidate.id));
    finding.value = true;
    try {
      const result = await clipsApi.findShorts(id, focus, known.size > 0);
      if (recordingId.value !== id) return;
      analysis.value = result;
      const added = result.candidates.filter(candidate => !known.has(candidate.id)).length;
      if (known.size) toast[added ? 'success' : 'info'](added ? `Found ${added} more.` : 'Nothing new. Try another theme.');
      else if (!added) toast.info('No strong moments were found in this recording.');
    } catch (cause) { toast.error((cause as Error).message); } finally { finding.value = false; }
  }

  function queueSave(id: string) {
    dirty.add(id); clearTimeout(timers.get(id)); pendingSaves.value = dirty.size;
    timers.set(id, setTimeout(() => { void flush(id); }, 700));
  }
  /** Saves a short's local changes now; resolves once the station has them. */
  async function flush(id: string): Promise<void> {
    clearTimeout(timers.get(id)); timers.delete(id);
    const previous = saves.get(id); if (previous) await previous;
    if (!dirty.has(id)) return;
    const operation = (async () => {
      const draft = workspace.value?.drafts.find(item => item.id === id);
      dirty.delete(id);
      if (!draft) return;
      try {
        // Only the revision comes back: changes made while saving stay local and save next.
        const saved = await clipsApi.save(id, draft.revision, draftInput(draft));
        draft.revision = saved.revision; draft.updatedAt = saved.updatedAt;
      } catch (cause) {
        if ((cause as ClipsRequestError).status === 409) { toast.info('A short was changed in another window. Its newer version is kept.'); void refresh(); }
        else { dirty.add(id); toast.error((cause as Error).message); }
      }
    })();
    saves.set(id, operation);
    try { await operation; } finally { if (saves.get(id) === operation) saves.delete(id); pendingSaves.value = dirty.size; }
  }
  /** The saved short for a suggestion, made with speaker framing the first time. */
  function ensureDraft(candidate: ClipShortCandidate, signal: AbortSignal, onProgress?: (fraction: number) => void): Promise<ClipDraft> {
    const existing = drafts.value.get(candidate.id);
    if (existing) return flush(existing.id).then(() => drafts.value.get(candidate.id) ?? existing);
    let pending = creating.get(candidate.id);
    if (!pending) {
      pending = createDraft(candidate, signal, onProgress).finally(() => creating.delete(candidate.id));
      creating.set(candidate.id, pending);
    }
    return pending;
  }
  async function createDraft(candidate: ClipShortCandidate, signal: AbortSignal, onProgress?: (fraction: number) => void) {
    const id = recordingId.value, transcript = words.value ?? [], length = durationMs.value, value = style.value;
    const { ranges } = trimRanges(candidate.ranges, transcript, value.maxSeconds * 1000);
    let framing: ClipReframeKeyframe[][] | null = null;
    try {
      const result = await analyzeSpeaker(clipsApi.media(id), ranges, { format: '9:16', signal, onProgress });
      framing = result.found ? result.paths : null;
    } catch (cause) { if (cancelled(cause)) throw cause; /* Centred instead. */ }
    const draft = await clipsApi.create(id, buildShort(candidate, { id, durationMs: length }, transcript, { format: '9:16', style: value, framing }));
    if (workspace.value && recordingId.value === id) workspace.value.drafts = [draft, ...workspace.value.drafts];
    return draft;
  }

  watch(recordingId, () => { void load(); }, { immediate: true });
  // Waiting for a transcript is quick to notice; otherwise drafts changed elsewhere appear within a minute.
  const poll = setInterval(() => { if (!document.hidden && (!transcribed.value || Date.now() % 60_000 < 5000)) void refresh(); }, 5000);
  onScopeDispose(() => { clearInterval(poll); for (const id of [...dirty]) void flush(id); });
  return { workspace, loading, error, recording, status, transcribed, analysis, candidates, drafts, previews, words, finding, requesting, pendingSaves, style, setStyle, trimmed, load, refresh, transcribe, find, queueSave, flush, ensureDraft };
}
