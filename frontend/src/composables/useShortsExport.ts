import { computed, onScopeDispose, ref } from 'vue';
import type { ClipDraft, ClipShortCandidate } from '../../../shared/clips';
import { clipsApi } from '@/lib/clips';
import { defaultExportOptions } from '@/lib/clip-export';
import { clipDeliveryFilename } from '@/lib/clip-delivery';
import { POST_EXTENSION, saveShortPost, type ShortsFolder } from '@/lib/shorts-folder';
import { useClipDeliveryStore, type ClipDeliveryEntry } from '@/stores/clip-delivery';

interface Row { candidateId: string; framing: number; jobId?: string; error?: string }
type Ensure = (candidate: ClipShortCandidate, signal: AbortSignal, onProgress?: (fraction: number) => void) => Promise<ClipDraft>;
const cancelled = (error: unknown) => (error as Error)?.name === 'AbortError';


/** Weight of each step in one short's progress: framing, rendering, then writing the file. */
function rowProgress(row: Row, entry: ClipDeliveryEntry | undefined) {
  if (row.error) return 1;
  if (!entry) return row.framing * .2;
  switch (entry.state) {
    case 'rendering': return .2 + entry.progress * .7;
    case 'saving': return .9 + entry.progress * .1;
    case 'ready': case 'queued': case 'waiting-live': return entry.state === 'ready' ? .9 : .2;
    default: return 1;
  }
}
const finished = (row: Row, entry: ClipDeliveryEntry | undefined) => !!row.error || !!entry && ['saved', 'delivered', 'download-requested', 'error', 'cancelled', 'expired'].includes(entry.state);
const failed = (row: Row, entry: ClipDeliveryEntry | undefined) => !!row.error || !!entry && ['error', 'cancelled', 'expired'].includes(entry.state);

/**
 * Exports shorts one after another into a folder: each is made (with speaker
 * framing) if needed, rendered by the station and written by the delivery store.
 */
export function useShortsExport(ensureDraft: Ensure) {
  const delivery = useClipDeliveryStore();
  const rows = ref<Row[]>([]), starting = ref(false), folder = ref('');
  let controller: AbortController | null = null;
  const entry = (row: Row) => row.jobId ? delivery.entries.find(value => value.id === row.jobId) : undefined;
  const progress = computed(() => rows.value.length ? rows.value.reduce((sum, row) => sum + rowProgress(row, entry(row)), 0) / rows.value.length : 0);
  const done = computed(() => !starting.value && rows.value.length > 0 && rows.value.every(row => finished(row, entry(row))));
  const problems = computed(() => rows.value.filter(row => failed(row, entry(row))).map(row => row.error || entry(row)?.message || 'This short could not be exported.'));
  const waitingLive = computed(() => rows.value.some(row => entry(row)?.state === 'waiting-live'));
  const running = computed(() => starting.value || rows.value.length > 0 && !done.value);

  async function start(candidates: ClipShortCandidate[], target: ShortsFolder | null) {
    if (running.value || !candidates.length) return;
    const current = controller = new AbortController();
    starting.value = true; folder.value = target?.name ?? '';
    rows.value = candidates.map(candidate => ({ candidateId: candidate.id, framing: 0 }));
    try {
      for (const [index, candidate] of candidates.entries()) {
        const row = rows.value[index]!;
        try {
          const draft = await ensureDraft(candidate, current.signal, fraction => { row.framing = fraction; });
          row.framing = 1;
          const options = defaultExportOptions(), job = await clipsApi.export(draft.id, draft.revision, options, true);
          const filename = clipDeliveryFilename(options, draft.short?.title ?? draft.name), name = target ? await target.reserve(filename, draft.short ? [POST_EXTENSION] : []) : filename;
          delivery.start(job, target ? { kind: 'file', name, handle: target.file(name), canRevealFolder: false } : { kind: 'download', name, canRevealFolder: false });
          // The video is what matters: a post file that cannot be written is left out.
          if (target && draft.short) void saveShortPost(target, name, draft.short).catch(() => undefined);
          row.jobId = job.id;
        } catch (cause) {
          if (cancelled(cause)) break;
          row.error = (cause as Error).message || 'This short could not be exported.';
        }
      }
    } finally { if (controller === current) starting.value = false; }
  }
  /** Stops speaker framing and every render that has not finished. */
  function stop() {
    controller?.abort();
    for (const row of rows.value) { if (row.jobId && !finished(row, entry(row))) void delivery.cancel(row.jobId); else if (!row.jobId) row.error ??= 'Stopped.'; }
  }
  function reset() { if (!running.value) { rows.value = []; folder.value = ''; } }
  onScopeDispose(() => controller?.abort());
  return { rows, progress, done, problems, waitingLive, running, folder, start, stop, reset };
}
