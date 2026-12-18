import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import type { ClipDraft, ClipDraftInput, ClipExportOptions, ClipWorkspace } from '../../../shared/clips';
import { useConfirmation } from '@/composables/useConfirmation';
import { clipsApi, ClipsRequestError } from '@/lib/clips';
import type { ClipDestination } from '@/lib/clip-delivery';
import { copyTimeline, hydrateTimeline, MAX_TIMELINE_MS, timelineDuration } from '@/lib/clip-timeline';
import { mediaReturnPath } from '@/lib/media-navigation';
import { refreshTimelinePreviews } from '@/lib/timeline-previews';
import { useClipDeliveryStore } from '@/stores/clip-delivery';
import { useIdentityStore } from '@/stores/identity';
import { useLibraryNavigationStore } from '@/stores/library-navigation';

interface Context {
  /** The open project's editable copy, shared with the timeline edits. */
  fields: ClipDraftInput;
  pause: () => void;
  /** Commits a half-typed field so it is saved too. */
  flushInput: () => void;
  pendingInput: Ref<boolean>;
  /** A drag or other gesture is under way: save after it. */
  editing: () => boolean;
  importing: () => boolean;
  /** A project was opened: reset playback, history and selection. */
  onReset: (saved: ClipDraft | null) => void;
  onLoaded: () => void;
  onClear: () => void;
  onRoute: () => void;
}
const SAVE_DELAY = 800;
/** A project with nothing in it yet, before one is opened. */
export const emptyDraft = (): ClipDraftInput => ({ name: '', inMs: 0, outMs: 1000, format: '16:9', fit: 'cover', positionX: .5, positionY: .5, timeline: { version: 1, background: '#000000', tracks: [] } });

/** Opens, saves and protects one clip project. Edits save themselves a moment after they are made. */
export function useClipProject(context: Context) {
  const route = useRoute(), router = useRouter(), identity = useIdentityStore(), navigationCache = useLibraryNavigationStore(), delivery = useClipDeliveryStore(), { confirmAction } = useConfirmation();
  const mediaReturn = computed(() => mediaReturnPath(route.query));
  const workspace = ref<ClipWorkspace | null>(navigationCache.clips()), draft = ref<ClipDraft | null>(null);
  const loading = ref(true), loadFailed = ref(false), saving = ref(false), busy = ref(false);
  const error = ref(''), saveError = ref(''), refreshError = ref(''), conflict = ref(false);
  const { fields } = context;
  const baseline = ref('');
  const recordingId = computed(() => String(route.params.recordingId ?? ''));
  const recording = computed(() => workspace.value?.recordings.find(item => item.id === recordingId.value));
  const drafts = computed(() => workspace.value?.drafts.filter(item => item.recordingId === recordingId.value) ?? []);
  const duration = computed(() => timelineDuration(fields.timeline!));
  const editable = computed(() => !loading.value && !loadFailed.value && recording.value?.status === 'complete' && (!draft.value || draft.value.canEdit));
  const snapshot = () => JSON.stringify({ ...fields, name: fields.name.trim() });
  const dirty = computed(() => !!baseline.value && (context.pendingInput.value || snapshot() !== baseline.value));
  const valid = computed(() => !!fields.name.trim() && fields.name.length <= 120 && duration.value >= 250 && duration.value <= MAX_TIMELINE_MS && fields.timeline!.tracks.some(track => track.items.some(item => item.kind !== 'audio')));
  const savedElsewhere = computed(() => !!draft.value && !!workspace.value?.drafts.some(item => item.id === draft.value?.id && item.revision > draft.value.revision));
  const state = computed(() => draft.value && !draft.value.canEdit ? 'read-only' : saving.value ? 'saving' : conflict.value || saveError.value || (dirty.value && !valid.value) ? 'unsaved' : dirty.value ? 'pending' : draft.value ? 'saved' : 'new');
  let sequence = 0, workspaceReadToken = 0, navigationToken = navigationCache.generation(), refreshing = false, mounted = true;
  let timer: ReturnType<typeof setTimeout> | undefined, poll: ReturnType<typeof setInterval> | undefined, inFlight: Promise<ClipDraft | null> | null = null;

  function resetLocal(saved: ClipDraft | null) {
    if (!recording.value) return;
    context.pause(); clearTimeout(timer); draft.value = saved;
    const initial = saved ? { name: saved.name, inMs: saved.inMs, outMs: saved.outMs, format: saved.format, fit: saved.fit, positionX: saved.positionX, positionY: saved.positionY } : { name: `${recording.value.name} · Clip`.slice(0, 120), inMs: 0, outMs: Math.round(Math.min(recording.value.durationMs, MAX_TIMELINE_MS)), format: '16:9' as const, fit: 'cover' as const, positionX: .5, positionY: .5 };
    Object.assign(fields, initial, { timeline: hydrateTimeline(saved ?? initial, recording.value) });
    context.pendingInput.value = false; baseline.value = snapshot(); conflict.value = false; error.value = ''; saveError.value = '';
    context.onReset(saved); refreshTimelinePreviews();
  }
  async function load() {
    const run = ++sequence, read = ++workspaceReadToken, token = navigationCache.generation(), account = identity.me?.id;
    context.pause(); loading.value = true; loadFailed.value = false; error.value = ''; refreshError.value = '';
    // Show only a previously acknowledged saved timeline while revalidating.
    // Editing stays disabled until the station responds; unsaved drafts are never cached.
    const savedId = typeof route.query.draft === 'string' ? route.query.draft : '', cached = savedId ? drafts.value.find(item => item.id === savedId) : null;
    if (recording.value && (!savedId || cached)) resetLocal(cached ?? null);
    try {
      const result = await clipsApi.workspace();
      if (run !== sequence || read !== workspaceReadToken || account !== identity.me?.id || token !== navigationCache.generation()) return;
      workspace.value = result; navigationToken = token; navigationCache.saveClips(result, token);
      if (!recording.value) { loadFailed.value = true; error.value = 'This recording is no longer available on this station.'; return; }
      const saved = savedId ? drafts.value.find(item => item.id === savedId) : null;
      if (savedId && !saved) { loadFailed.value = true; error.value = 'This draft is no longer available. Return to the recording library or create a new project.'; return; }
      resetLocal(saved ?? null); loading.value = false; context.onLoaded();
    } catch (cause) {
      if (run === sequence && account === identity.me?.id && token === navigationCache.generation()) { loadFailed.value = true; error.value = (cause as Error).message; }
    } finally { if (run === sequence) loading.value = false; }
  }
  async function refresh() {
    if (refreshing) return; refreshing = true;
    const run = sequence, read = ++workspaceReadToken, token = navigationCache.generation(), account = identity.me?.id;
    try {
      const result = await clipsApi.workspace();
      if (run !== sequence || read !== workspaceReadToken || !identity.isAuthenticated || account !== identity.me?.id || token !== navigationCache.generation()) return;
      workspace.value = result; refreshError.value = ''; navigationToken = token; navigationCache.saveClips(result, token);
      const saved = result.drafts.find(item => item.id === draft.value?.id); if (saved && draft.value) draft.value = { ...draft.value, canEdit: saved.canEdit };
    } catch { if (run === sequence && account === identity.me?.id && token === navigationCache.generation()) refreshError.value = 'The station could not be reached. Your edits are still here.'; }
    finally { refreshing = false; }
  }

  /** Saves now. A copy becomes a new project of your own, which you go on editing. */
  async function save(copy = false): Promise<ClipDraft | null> {
    context.flushInput(); clearTimeout(timer);
    while (inFlight) await inFlight;
    if (!copy && !dirty.value && draft.value) return draft.value;
    if (loading.value || loadFailed.value || !recording.value || !valid.value || (!copy && (!editable.value || conflict.value))) return null;
    const run = sequence, input = copyTimeline({ ...fields, name: fields.name.trim() }), sent = snapshot(), flag = copy ? busy : saving;
    if (copy) input.name = `${input.name.slice(0, 115)} copy`;
    const work = (async () => {
      flag.value = true;
      try {
        const saved = draft.value && !copy ? await clipsApi.save(draft.value.id, draft.value.revision, input) : await clipsApi.create(recordingId.value, input);
        if (run !== sequence) return null;
        workspaceReadToken++; draft.value = saved; conflict.value = false; saveError.value = '';
        // Edits made while saving stay unsaved and are saved next.
        if (copy) { Object.assign(fields, input); baseline.value = snapshot(); } else baseline.value = sent;
        if (workspace.value) workspace.value.drafts = [...workspace.value.drafts.filter(item => item.id !== saved.id), saved];
        if (route.query.draft !== saved.id) await router.replace({ path: route.path, query: { draft: saved.id, ...(mediaReturn.value ? { returnTo: mediaReturn.value } : {}) } });
        if (copy) toast.success('Your own copy is ready to edit.');
        return saved;
      } catch (cause) {
        if (run !== sequence) return null;
        if (cause instanceof ClipsRequestError && cause.status === 409) conflict.value = true; else saveError.value = (cause as Error).message;
        return null;
      } finally { if (run === sequence) flag.value = false; }
    })();
    inFlight = work;
    try { return await work; } finally { if (inFlight === work) inFlight = null; if (!copy && dirty.value && !conflict.value && !saveError.value) schedule(); }
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(autosave, SAVE_DELAY); }
  function autosave() {
    if (!dirty.value || !editable.value || !valid.value || conflict.value || busy.value) return;
    if (context.editing() || context.pendingInput.value) { schedule(); return; }
    void save();
  }
  /** Saves anything outstanding; false if something is still unsaved. */
  async function flush() {
    clearTimeout(timer); context.flushInput();
    while (inFlight) await inFlight;
    if (dirty.value && editable.value && valid.value && !conflict.value) await save();
    return !dirty.value;
  }
  async function mayLeave() {
    if (busy.value || context.importing()) { toast.info('Wait for the current import or export to finish.'); return false; }
    return await flush() || await confirmAction({ title: 'Leave this project without saving?', description: 'Your latest edits could not be saved. Saved drafts and original media stay safe.', confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing', tone: 'danger' });
  }
  async function reloadDraft() {
    if (dirty.value && !await confirmAction({ title: 'Reload the saved project?', description: 'Your unsaved edits will be replaced with the latest saved draft. Original media stays untouched.', confirmLabel: 'Reload draft', cancelLabel: 'Keep editing' })) return;
    await load();
  }
  const draftLocation = (id?: string) => ({ path: route.path, query: { ...(id ? { draft: id } : {}), ...(mediaReturn.value ? { returnTo: mediaReturn.value } : {}) } });
  async function newProject() {
    if (!route.query.draft && !await mayLeave()) return;
    if (route.query.draft) await router.push(draftLocation()); else resetLocal(null);
  }
  async function exportDraft(options: ClipExportOptions, destination: ClipDestination) {
    context.flushInput(); if (busy.value || !valid.value || !editable.value) return false;
    while (inFlight) await inFlight;
    const saved = dirty.value || !draft.value ? await save() : draft.value; if (!saved) return false;
    const run = sequence; busy.value = true;
    try {
      const job = await clipsApi.export(saved.id, saved.revision, options, true); if (run !== sequence) return false;
      delivery.start(job, destination); workspaceReadToken++;
      if (workspace.value) workspace.value.exports = [job, ...workspace.value.exports.filter(item => item.id !== job.id)];
      return true;
    } catch (cause) {
      if (run === sequence) { conflict.value = cause instanceof ClipsRequestError && cause.status === 409; error.value = (cause as Error).message; }
      return false;
    } finally { if (run === sequence) busy.value = false; }
  }
  function clear() {
    sequence++; workspaceReadToken++; clearTimeout(timer); context.pause();
    workspace.value = null; draft.value = null; baseline.value = ''; busy.value = false; saving.value = false;
    fields.timeline = { version: 1, background: '#000000', tracks: [] }; fields.name = '';
    error.value = ''; saveError.value = ''; refreshError.value = ''; conflict.value = false; loadFailed.value = false;
    context.onClear();
  }
  function dataCleared() { clear(); if (identity.isAuthenticated) void load(); }
  function beforeUnload(event: BeforeUnloadEvent) { context.flushInput(); if (dirty.value || context.importing()) { event.preventDefault(); event.returnValue = ''; void flush(); } }

  onBeforeRouteLeave(mayLeave);
  onBeforeRouteUpdate(async to => { if (to.fullPath !== route.fullPath && !(to.path === route.path && to.query.draft === draft.value?.id)) return mayLeave(); });
  watch(() => [identity.ready && identity.isAuthenticated ? identity.me?.id : null, recordingId.value, route.query.draft], ([authenticated], previous) => {
    if (route.name !== 'clip-editor') return;
    context.onRoute();
    if (previous?.[0] && previous[0] !== authenticated) clear();
    if (!authenticated) { clear(); return; }
    if (typeof route.query.draft === 'string' && route.query.draft === draft.value?.id && draft.value?.recordingId === recordingId.value) return;
    void load();
  }, { immediate: true });
  onMounted(async () => {
    window.addEventListener('beforeunload', beforeUnload); window.addEventListener('lumen:data-cleared', dataCleared);
    await identity.ensureLoaded(); if (!mounted) return;
    poll = setInterval(() => { if (identity.isAuthenticated && !document.hidden && !loading.value) void refresh(); }, 2500);
  });
  onBeforeUnmount(() => {
    if (workspace.value) navigationCache.saveClips(workspace.value, navigationToken);
    mounted = false; sequence++; clearTimeout(timer); clearInterval(poll);
    window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('lumen:data-cleared', dataCleared);
  });

  return {
    fields, workspace, draft, recordingId, recording, drafts, duration, loading, loadFailed, saving, busy, error, saveError, refreshError, conflict,
    dirty, valid, editable, savedElsewhere, state, mediaReturn, navigationToken: () => navigationToken, generation: () => sequence, touched: () => { workspaceReadToken++; },
    load, refresh, save, schedule, flush, reloadDraft, newProject, draftLocation, exportDraft,
  };
}
