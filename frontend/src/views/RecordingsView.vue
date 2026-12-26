<script setup lang="ts">
import { keys as keyLabel } from '@/lib/platform-keys';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import EmptyStateArtwork from '@/components/empty-state/EmptyStateArtwork.vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogClose } from '@/components/ui/dialog';
import { ArrowLeft, ArrowUpRight, Check, Clapperboard, Copy, Download, Film, FolderOpen, Grid2X2, HardDrive, Link2, List, Music2, PanelLeftClose, PanelLeftOpen, Play, RefreshCw, Scissors, Search, ShieldCheck, Sparkles, Trash2, Users, X } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { LoadingSkeleton, Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import LoginGate from '@/components/shell/LoginGate.vue';
import RecordingThumbnail from '@/components/clips/RecordingThumbnail.vue';
import LibraryActions from '@/components/clips/LibraryActions.vue';
import type { LibraryAction } from '@/components/clips/LibraryActions.vue';
import { clipsApi } from '@/lib/clips';
import { mediaReturnPath } from '@/lib/media-navigation';
import { copyTimeline, timelineDuration } from '@/lib/clip-timeline';
import { audioExport, exportLabel, exportOptions } from '@/lib/clip-export';
import { studioApi } from '@/lib/studio/api';
import { dataTransferApi } from '@/lib/data-transfer-api';
import { useConfirmation } from '@/composables/useConfirmation';
import { useIdentityStore } from '@/stores/identity';
import { usePeopleStore } from '@/stores/people';
import PersonAvatar from '@/components/identity/PersonAvatar.vue';
import { useLibraryNavigationStore } from '@/stores/library-navigation';
import { hasKeyboardPopup, isPrimaryKey } from '@/lib/keyboard-scope';
import type { ClipDraft, ClipExport, ClipRecording, ClipSettings, ClipWorkspace } from '../../../shared/clips';
import type { TransferSelection } from '../../../shared/data-transfer';
import '@/styles/clips.css';
import '@/styles/recording-library.css';
import { Notice } from '@/components/ui/notice';

type Collection = 'recordings' | 'mine' | 'team' | 'exports';
const identity = useIdentityStore(), people = usePeopleStore(), route = useRoute(), router = useRouter();
const mediaReturn = computed(() => mediaReturnPath(route.query));
const focusedExportId = computed(() => typeof route.query.export === 'string' ? route.query.export : null);
const collection = computed<Collection>(() => focusedExportId.value ? 'exports' : ['mine', 'team', 'exports'].includes(String(route.query.collection)) ? route.query.collection as Collection : 'recordings');
const { confirmAction } = useConfirmation();
const navigationCache = useLibraryNavigationStore(), remembered = navigationCache.recordings(collection.value);
let navigationToken = navigationCache.generation(), navigationCollection = collection.value;
const workspace = ref<ClipWorkspace | null>(navigationCache.clips()), loading = ref(false), error = ref('');
const search = ref(remembered?.search ?? ''), filter = ref<'all' | 'ready'>(remembered?.filter ?? 'all'), recovering = ref(''), copying = ref(''), cancelling = ref(''), deleting = ref(''), deletingProject = ref('');
const selectedExportIds = ref<string[]>([]), deletingExports = ref(false);
const storageOpen = ref(false), storageLoading = ref(false), storageError = ref(''), storagePath = ref(''), stationPath = ref(''), backupPath = ref('');
const sidebarOpen = ref(remembered?.sidebar ?? true), view = ref<'grid' | 'list'>(remembered?.view ?? 'grid'), order = ref<'recent' | 'name'>(remembered?.order ?? 'recent'), searchField = ref<HTMLInputElement | null>(null);
const newProjectOpen = ref(false), newProjectSearch = ref(''), newProjectField = ref<HTMLInputElement | null>(null);
const titles: Record<Collection, string> = { recordings: 'All recordings', mine: 'My projects', team: 'Team projects', exports: 'Previous exports' };
const descriptions: Record<Collection, string> = { recordings: 'Original recordings, ready for your next edit.', mine: 'Your saved edits. Pick up where you left off.', team: 'Browse your team’s work, or make a copy to edit.', exports: 'Earlier exports kept on this station. New exports save to your device instead.' };
let sequence = 0, refreshing = false, mounted = true, timer: ReturnType<typeof setInterval> | undefined;
const mine = computed(() => workspace.value?.drafts.filter(draft => draft.ownerId === identity.me?.id) ?? []);
const team = computed(() => workspace.value?.drafts.filter(draft => draft.ownerId !== identity.me?.id) ?? []);
const readyCount = computed(() => workspace.value?.recordings.filter(recording => recording.status === 'complete').length ?? 0);
const previousExports = computed(() => workspace.value?.exports.filter(job => !job.temporary || job.id === focusedExportId.value) ?? []);
const deletableExports = computed(() => previousExports.value.filter(job => identity.me?.isAdmin || job.ownerId === identity.me?.id));
const selectedExports = computed(() => deletableExports.value.filter(job => selectedExportIds.value.includes(job.id)));
const activeExports = computed(() => previousExports.value.filter(job => ['queued', 'waiting-live', 'exporting'].includes(job.status)).length);
const navigation = computed(() => [
  { id: 'recordings' as const, label: 'All recordings', icon: Film, count: workspace.value?.recordings.length ?? 0 },
  { id: 'mine' as const, label: 'My projects', icon: Scissors, count: mine.value.length },
  { id: 'team' as const, label: 'Team projects', icon: Users, count: team.value.length },
  ...(previousExports.value.length ? [{ id: 'exports' as const, label: 'Previous exports', icon: Download, count: previousExports.value.length }] : []),
]);
function matching(...values: (string | undefined)[]) { const words = search.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean), text = values.filter(Boolean).join(' ').toLocaleLowerCase(); return words.every(word => text.includes(word)); }
function sorted<T extends { name: string; createdAt: string; updatedAt?: string }>(items: T[]) { return [...items].sort((a, b) => order.value === 'name' ? a.name.localeCompare(b.name) : (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt)); }
const recordings = computed(() => sorted((workspace.value?.recordings ?? []).filter(recording => (filter.value === 'all' || recording.status === 'complete') && matching(recording.name))));
const projects = computed(() => sorted((collection.value === 'mine' ? mine.value : team.value).filter(draft => matching(draft.name, draft.ownerName, recordingFor(draft.recordingId)?.name))));
const exports = computed(() => sorted(previousExports.value.filter(job => matching(job.name, job.status, ownerFor(job.ownerId)))));
const visibleCount = computed(() => collection.value === 'recordings' ? recordings.value.length : collection.value === 'exports' ? exports.value.length : projects.value.length);
const totalCount = computed(() => navigation.value.find(item => item.id === collection.value)?.count ?? 0);
const availableRecordings = computed(() => [...workspace.value?.recordings ?? []].filter(recording => recording.status === 'complete' && recording.name.toLocaleLowerCase().includes(newProjectSearch.value.trim().toLocaleLowerCase())).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
const storedBytes = computed(() => workspace.value?.recordings.reduce((sum, recording) => sum + recording.bytes, 0) ?? 0);
function collectionUrl(id: Collection) { return { path: '/recordings', query: { ...(id === 'recordings' ? {} : { collection: id }), ...(mediaReturn.value ? { returnTo: mediaReturn.value } : {}) } }; }
function editorUrl(id: string, draftId?: string, play = false) {
  const query = new URLSearchParams({ ...(draftId ? { draft: draftId } : play ? { play: '1' } : {}), ...(mediaReturn.value ? { returnTo: mediaReturn.value } : {}) });
  return `/recordings/${encodeURIComponent(id)}/editor${query.size ? `?${query}` : ''}`;
}
function recordingFor(id: string) { return workspace.value?.recordings.find(recording => recording.id === id); }
function ownerFor(id: string) { return id === identity.me?.id ? 'You' : workspace.value?.drafts.find(draft => draft.ownerId === id)?.ownerName ?? 'Team member'; }
function date(value: string) { return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
function fullDate(value: string) { return new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
function size(bytes: number) { return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`; }
function duration(ms: number) { const seconds = Math.max(0, Math.round(ms / 1000)), hours = Math.floor(seconds / 3600); return `${hours ? hours + ':' : ''}${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`; }
function projectDuration(settings: ClipSettings) { return duration(settings.timeline ? timelineDuration(settings.timeline) : settings.outMs - settings.inMs); }
function status(value: string) { return ({ complete: 'Ready to edit', finalizing: 'Processing', stopping: 'Processing', error: 'Needs attention', interrupted: 'Interrupted', recording: 'Recording', starting: 'Starting' } as Record<string, string>)[value] ?? value; }
function exportStatus(job: ClipExport) { return ({ complete: 'Ready to download', 'waiting-live': 'Queued', queued: 'Queued', exporting: `Exporting · ${Math.round(job.progress * 100)}%`, cancelled: 'Cancelled', error: 'Export failed', interrupted: 'Interrupted' } as Record<string, string>)[job.status]; }
function isActive(job: ClipExport) { return ['queued', 'waiting-live', 'exporting'].includes(job.status); }
async function load(quiet = false) {
  const run = ++sequence, token = navigationCache.generation(), account = identity.me?.id; refreshing = true; if (!quiet) loading.value = true;
  try { const result = await clipsApi.workspace(); if (run === sequence && account === identity.me?.id && token === navigationCache.generation()) { workspace.value = result; error.value = ''; navigationToken = token; navigationCache.saveClips(result, token); } }
  catch (cause) { if (run === sequence && account === identity.me?.id && token === navigationCache.generation()) error.value = (cause as Error).message; }
  finally { if (run === sequence) { loading.value = false; refreshing = false; } }
}
async function recover(id: string) {
  if (recovering.value) return; recovering.value = id;
  try { await studioApi.recover(id); toast.success('Recovery started. Original chunks are retained.'); await load(true); }
  catch (cause) { toast.error((cause as Error).message); }
  finally { recovering.value = ''; }
}
async function copyLink(url: string) { try { await navigator.clipboard.writeText(new URL(url, window.location.origin).href); toast.success('Link copied. Teammates will need to sign in to this station.'); } catch { toast.error('Could not copy the link. Open the editor and copy its address instead.'); } }
async function copyProject(draft: ClipDraft) {
  if (copying.value) return; copying.value = draft.id;
  try {
    const saved = await clipsApi.create(draft.recordingId, { name: `${draft.name.slice(0, 113)} · Copy`, inMs: draft.inMs, outMs: draft.outMs, format: draft.format, fit: draft.fit, positionX: draft.positionX, positionY: draft.positionY, ...(draft.timeline ? { timeline: copyTimeline(draft.timeline) } : {}) });
    await router.push(editorUrl(draft.recordingId, saved.id));
  } catch (cause) { toast.error((cause as Error).message); }
  finally { copying.value = ''; }
}
async function deleteProject(draft: ClipDraft) {
  if (!draft.canEdit || deletingProject.value) return;
  const confirmed = await confirmAction({
    title: 'Delete project?',
    items: [{ name: draft.name, description: 'Clip project', kind: 'project' }],
    description: 'This project will be removed from Projects.',
    note: 'The original recording and existing exports will stay available.',
    confirmLabel: 'Delete project', tone: 'danger',
  });
  if (!confirmed) return;
  deletingProject.value = draft.id;
  try {
    await clipsApi.remove(draft.id, draft.revision);
    if (workspace.value) workspace.value.drafts = workspace.value.drafts.filter(item => item.id !== draft.id);
    await load(true);
    toast.success('Project deleted. The original recording and exports remain.');
  } catch (cause) {
    toast.error((cause as Error).message);
    await load(true);
  } finally { deletingProject.value = ''; }
}
async function cancelExport(job: ClipExport) {
  if (cancelling.value) return; cancelling.value = job.id;
  try { await clipsApi.cancel(job.id); await load(true); toast.success('Export cancelled. The saved project is unchanged.'); }
  catch (cause) { toast.error((cause as Error).message); }
  finally { cancelling.value = ''; }
}
function toggleExportSelection(id: string) {
  selectedExportIds.value = selectedExportIds.value.includes(id) ? selectedExportIds.value.filter(value => value !== id) : [...selectedExportIds.value, id];
}
async function deleteExports(jobs: ClipExport[], all = false) {
  if (deletingExports.value || !jobs.length) return;
  const count = jobs.length;
  const confirmed = await confirmAction({
    title: all ? 'Delete all exports?' : count === 1 ? 'Delete export?' : 'Delete selected exports?',
    items: jobs.map(job => ({ name: job.name, description: 'Export', kind: 'export' })),
    description: count === 1 ? 'This export will be removed from Previous exports.' :
      `${count} ${all && !identity.me?.isAdmin ? 'of your ' : ''}exports will be removed from this station${all && search.value ? ', including those hidden by search' : ''}.`,
    note: 'Exports still processing will stop. Their station files will be removed. Projects, original recordings, and copies already saved to your device will stay.',
    confirmLabel: count === 1 ? 'Delete export' : `Delete ${count} exports`, tone: 'danger',
  });
  if (!confirmed) return;
  deletingExports.value = true;
  try {
    const ids = jobs.map(job => job.id), result = await clipsApi.removeExports(ids);
    if (workspace.value) workspace.value.exports = workspace.value.exports.filter(job => !ids.includes(job.id));
    selectedExportIds.value = selectedExportIds.value.filter(id => !ids.includes(id));
    await load(true);
    if (result.filesRemoved) toast.success(result.deleted === 1 ? 'Export deleted.' : `${result.deleted} exports deleted.`);
    else toast.warning('Exports were removed from the library, but some station files could not be cleared. Check station storage.');
  } catch (cause) { toast.error((cause as Error).message); await load(true); }
  finally { deletingExports.value = false; }
}
async function showStorage() {
  storageOpen.value = true; storageLoading.value = true; storageError.value = '';
  try {
    const value = await studioApi.recordingStorage();
    storagePath.value = value.recordingsDirectory; stationPath.value = value.stationDirectory; backupPath.value = value.backupDirectory;
  } catch (cause) { storageError.value = (cause as Error).message; }
  finally { storageLoading.value = false; }
}
async function copyStoragePath() {
  try { await navigator.clipboard.writeText(storagePath.value); toast.success('Recording folder path copied.'); }
  catch { toast.error('Could not copy the path. Select and copy it instead.'); }
}
async function deleteRecording(recording: ClipRecording) {
  if (!identity.me?.isAdmin || deleting.value) return;
  deleting.value = recording.id;
  const selection: TransferSelection = { bibles: [], songs: [], presentations: [], notes: [], media: [], scenes: [], recordings: [recording.id], setlists: [], clips: [], settings: false };
  let token = '';
  try {
    const review = await dataTransferApi.previewClear(selection); token = review.token;
    if (review.blockers.length) { toast.error(review.blockers[0]); return; }
    const confirmed = await confirmAction({
      title: 'Delete recording?',
      items: [{ name: recording.name, description: 'Recording', kind: 'recording' }],
      description: 'This recording will be removed from Recordings.',
      note: 'A recovery copy stays in station backups, so this will not free disk space yet. Saved projects and exports using this recording must be removed first.',
      confirmLabel: 'Delete recording', tone: 'danger',
    });
    if (!confirmed) return;
    await dataTransferApi.clear(token, 'CLEAR'); token = '';
    await load(true); toast.success('Recording removed. A recovery copy is in station backups.');
  } catch (cause) { toast.error((cause as Error).message); }
  finally { if (token) void dataTransferApi.discardClear(token).catch(() => {}); deleting.value = ''; }
}
function recordingActions(recording: ClipRecording): LibraryAction[] {
  const actions: LibraryAction[] = [];
  if (recording.status === 'complete') actions.push(
    { label: 'Open editor', icon: Play, run: () => { void router.push(editorUrl(recording.id, undefined, true)); } },
    { label: 'Create a new project', icon: Scissors, run: () => { void router.push(editorUrl(recording.id)); } },
    { label: 'Make shorts', icon: Sparkles, run: () => { void router.push({ name: 'shorts-studio', params: { recordingId: recording.id }, query: mediaReturn.value ? { returnTo: mediaReturn.value } : {} }); } },
    { label: 'Download original', icon: Download, href: clipsApi.original(recording.id) },
    { label: 'Copy recording link', icon: Link2, run: () => { void copyLink(editorUrl(recording.id)); } },
  );
  else if (['interrupted', 'error'].includes(recording.status) && identity.can('*', 'author')) actions.push({ label: 'Recover recording', icon: RefreshCw, disabled: !!recovering.value, run: () => { void recover(recording.id); } });
  if (identity.me?.isAdmin && !['starting', 'recording', 'stopping', 'finalizing'].includes(recording.status)) actions.push({ label: 'Delete recording', icon: Trash2, disabled: !!deleting.value, run: () => { void deleteRecording(recording); } });
  return actions;
}
function projectActions(draft: ClipDraft): LibraryAction[] { return [
  { label: draft.canEdit ? 'Open project' : 'View project', icon: Scissors, run: () => { void router.push(editorUrl(draft.recordingId, draft.id)); } },
  { label: 'Make your own copy', icon: Copy, disabled: !!copying.value, run: () => { void copyProject(draft); } },
  { label: 'Copy project link', icon: Link2, run: () => { void copyLink(editorUrl(draft.recordingId, draft.id)); } },
  ...(draft.canEdit ? [{ label: 'Delete project', icon: Trash2, disabled: !!deletingProject.value, run: () => { void deleteProject(draft); } }] : []),
]; }
function exportActions(job: ClipExport): LibraryAction[] { return identity.me?.isAdmin || job.ownerId === identity.me?.id ? [
  { label: 'Delete export', icon: Trash2, disabled: deletingExports.value, run: () => { void deleteExports([job]); } },
] : []; }
function keyboard(event: KeyboardEvent) { if (!event.repeat && isPrimaryKey(event, 'k') && !newProjectOpen.value && !hasKeyboardPopup()) { event.preventDefault(); searchField.value?.focus(); searchField.value?.select(); } }
function libraryChanged() { if (identity.isAuthenticated) void load(true); }
function focusProjectSearch(event: Event) { event.preventDefault(); void nextTick(() => newProjectField.value?.focus()); }
function saveNavigation(key: Collection) {
  navigationCache.saveRecordings(key, { search: search.value, filter: filter.value, view: view.value, order: order.value, sidebar: sidebarOpen.value, scroll: document.querySelector<HTMLElement>('.library-scroll-area')?.scrollTop ?? 0 }, navigationToken);
}
function restoreNavigation(key: Collection) {
  const state = navigationCache.recordings(key);
  search.value = state?.search ?? ''; filter.value = state?.filter ?? 'all'; selectedExportIds.value = [];
  if (state) { view.value = state.view; order.value = state.order; sidebarOpen.value = state.sidebar; }
  void nextTick(() => { const list = document.querySelector<HTMLElement>('.library-scroll-area'); if (list) list.scrollTop = state?.scroll ?? 0; });
}
function dataCleared() {
  sequence++; workspace.value = null; error.value = ''; search.value = ''; filter.value = 'all'; selectedExportIds.value = []; newProjectOpen.value = false; storageOpen.value = false;
  if (identity.isAuthenticated) void load();
}
watch(collection, (key, previous) => { if (route.name !== 'recordings') return; saveNavigation(previous); navigationCollection = key; restoreNavigation(key); });
let handledMediaExport: string | null = null;
watch([focusedExportId, loading, workspace], async ([id]) => {
  if (!id) { handledMediaExport = null; return; }
  if (loading.value || !workspace.value || handledMediaExport === id) return;
  handledMediaExport = id;
  search.value = ''; filter.value = 'all';
  if (!workspace.value.exports.some(job => job.id === id)) {
    toast.info('This export is no longer available. Refresh its usage in Media.'); return;
  }
  await nextTick();
  const card = document.querySelector<HTMLElement>(`[data-export-id="${CSS.escape(id)}"]`);
  card?.scrollIntoView({ block: 'center' });
  card?.querySelector<HTMLElement>('button, input, a')?.focus({ preventScroll: true });
}, { flush: 'post', immediate: true });
watch(() => identity.ready && identity.isAuthenticated ? identity.me?.id : null, (authenticated, previous) => { if (previous && previous !== authenticated) { dataCleared(); return; } if (authenticated) void load(); else { sequence++; workspace.value = null; newProjectOpen.value = false; } }, { immediate: true });
onMounted(async () => { if (remembered && !focusedExportId.value) void nextTick(() => { const list = document.querySelector<HTMLElement>('.library-scroll-area'); if (list) list.scrollTop = remembered.scroll; }); window.addEventListener('keydown', keyboard); window.addEventListener('lumen:library-imported', libraryChanged); window.addEventListener('lumen:data-cleared', dataCleared); await identity.ensureLoaded(); if (!mounted) return; people.start(); timer = setInterval(() => { if (identity.isAuthenticated && !document.hidden && !refreshing) void load(true); }, 5000); });
onBeforeUnmount(() => { saveNavigation(navigationCollection); if (workspace.value) navigationCache.saveClips(workspace.value, navigationToken); mounted = false; sequence++; if (timer) clearInterval(timer); window.removeEventListener('keydown', keyboard); window.removeEventListener('lumen:library-imported', libraryChanged); window.removeEventListener('lumen:data-cleared', dataCleared); });
</script>

<template>
  <LoginGate v-if="identity.ready && !identity.isAuthenticated" />
  <main v-else class="clips-app recording-library" data-testid="recording-library">
    <WorkspaceHeader>
      <div class="clips-header-location library-header-location"><span class="clips-header-divider" /><Clapperboard :size="15" /><span>Post-production</span></div>
      <div class="clips-header-actions"><span class="clips-safe-label"><ShieldCheck :size="14" />Separate from live production</span><RouterLink :to="mediaReturn ?? identity.home" class="clip-button clip-button-quiet"><ArrowLeft :size="14" /><span>{{ mediaReturn ? 'Back to Media' : identity.home === '/studio' ? 'Back to Studio' : 'Back to Lumen' }}</span></RouterLink></div>
    </WorkspaceHeader>
    <div class="library-workspace" :class="{ 'library-sidebar-collapsed': !sidebarOpen }">
      <aside class="library-sidebar" aria-label="Recording collections">
        <div class="library-station"><span class="library-station-icon"><FolderOpen :size="20" :stroke-width="1.5" /></span><div><strong>Media workspace</strong><span>Saved on this station</span></div><button class="clip-icon-button library-sidebar-toggle" :aria-label="sidebarOpen ? 'Collapse library sidebar' : 'Expand library sidebar'" :aria-expanded="sidebarOpen" @click="sidebarOpen = !sidebarOpen"><PanelLeftClose v-if="sidebarOpen" :size="16" /><PanelLeftOpen v-else :size="16" /></button></div>
        <div class="library-nav-label">LIBRARY</div>
        <nav class="library-navigation" aria-label="Library navigation"><RouterLink v-for="item in navigation" :key="item.id" :to="collectionUrl(item.id)" :aria-label="item.label" :aria-current="collection === item.id ? 'page' : undefined" :class="{ active: collection === item.id }" :title="item.label"><component :is="item.icon" :size="17" :stroke-width="1.6" /><span>{{ item.label }}</span><small>{{ item.count }}</small></RouterLink></nav>
        <div class="library-sidebar-bottom"><div class="library-station-health" :class="{ protected: workspace?.liveProtected }"><ShieldCheck :size="16" /><div><strong>{{ workspace?.liveProtected ? 'Exports on hold' : 'Production stays separate' }}</strong><p>{{ workspace?.blockReason || 'Your edits never change the live Program.' }}</p></div></div><div class="library-storage"><HardDrive :size="14" /><span>{{ workspace?.recordings.length ?? 0 }} recordings · {{ size(storedBytes) }}</span></div><div class="library-user"><PersonAvatar :avatar="identity.me?.avatar" :size="30" /><div><strong>{{ identity.me?.displayName || identity.me?.username }}</strong><small>Your editing workspace</small></div></div></div>
      </aside>
      <section class="library-main" aria-label="Media library">
        <header class="library-main-header"><div><div class="library-breadcrumb"><FolderOpen :size="13" /><span>Library</span><span>/</span><span>{{ titles[collection] }}</span></div><h1>{{ titles[collection] }}</h1><p>{{ descriptions[collection] }}</p></div><div class="library-main-actions"><button v-if="collection === 'recordings' && identity.me?.isAdmin" class="clip-button" @click="showStorage"><HardDrive :size="14" />Storage</button><button v-if="collection === 'exports' && selectedExports.length" class="clip-button" :disabled="deletingExports" @click="deleteExports(selectedExports)"><Trash2 :size="14" />Delete selected ({{ selectedExports.length }})</button><button v-if="collection === 'exports' && deletableExports.length" class="clip-button" :disabled="deletingExports" @click="deleteExports(deletableExports, true)"><Trash2 :size="14" />{{ identity.me?.isAdmin ? 'Delete all exports' : 'Delete my exports' }}</button><button class="clip-icon-button" :disabled="loading" aria-label="Refresh recordings" title="Refresh library" @click="load()"><SkeletonIndicator v-if="loading" /><RefreshCw v-else :size="15" /></button><button v-if="readyCount && collection !== 'exports'" class="clip-button clip-button-primary" @click="newProjectSearch = ''; newProjectOpen = true"><Scissors :size="14" />New project</button></div></header>
        <div class="library-toolbar">
          <div v-if="collection === 'recordings'" class="library-tabs" aria-label="Filter recordings"><button :aria-pressed="filter === 'all'" :class="{ active: filter === 'all' }" @click="filter = 'all'">All recordings <span>{{ workspace?.recordings.length ?? 0 }}</span></button><button :aria-pressed="filter === 'ready'" :class="{ active: filter === 'ready' }" @click="filter = 'ready'">Ready to edit <span>{{ readyCount }}</span></button></div>
          <div v-else class="library-collection-count">{{ totalCount }} {{ collection === 'exports' ? 'exports' : 'projects' }}<span v-if="collection === 'exports' && activeExports">{{ activeExports }} in progress</span></div>
          <div class="library-tool-options"><label data-field-group class="library-search"><Search :size="15" /><input ref="searchField" v-model="search" :aria-label="collection === 'recordings' ? 'Search recordings' : collection === 'exports' ? 'Search exports' : 'Search projects'" :placeholder="collection === 'recordings' ? 'Search recordings…' : collection === 'exports' ? 'Search exports…' : 'Search projects or people…'" /><button v-if="search" class="library-search-clear" aria-label="Clear search" @click="search = ''"><X :size="12" /></button><kbd v-else>{{ keyLabel('mod+k') }}</kbd></label><label class="library-sort"><span class="sr-only">Sort library</span><select v-model="order" aria-label="Sort library"><option value="recent">Recent first</option><option value="name">Name A–Z</option></select></label><div class="library-view-options" aria-label="Library layout"><button :aria-pressed="view === 'grid'" :class="{ active: view === 'grid' }" aria-label="Grid view" title="Grid view" @click="view = 'grid'"><Grid2X2 :size="15" /></button><button :aria-pressed="view === 'list'" :class="{ active: view === 'list' }" aria-label="List view" title="List view" @click="view = 'list'"><List :size="16" /></button></div></div>
        </div>
        <div class="library-scroll-area">
          <Notice v-if="error" class="clips-inline-error library-error" :message="error"><template #actions><button type="button" @click="load()">Try again</button></template></Notice>
          <LoadingSkeleton v-if="(!identity.ready || loading) && !workspace" label="Loading your library" class="library-cards library-skeleton" :class="{ 'library-view-list': view === 'list' }">
            <div v-for="item in 6" :key="item" class="library-card" aria-hidden="true">
              <Skeleton class="library-skeleton-preview" height="auto" :radius="9" />
              <div class="library-card-details library-skeleton-details"><Skeleton :width="item % 2 ? '72%' : '86%'" :height="13" /><Skeleton width="54%" :height="10" /><div class="library-skeleton-footer"><Skeleton :width="80" :height="10" /><Skeleton :width="22" :height="22" :radius="5" /></div></div>
            </div>
          </LoadingSkeleton>
          <div v-else-if="!visibleCount && !error" class="clips-empty library-empty"><EmptyStateIcon v-if="search || filter === 'ready'" subject="search" /><EmptyStateArtwork v-else :subject="collection === 'team' ? 'team' : collection === 'mine' ? 'clips' : 'recordings'" /><h2>{{ search || filter === 'ready' ? collection === 'recordings' ? 'No matching recordings' : 'Nothing matches your search' : collection === 'mine' ? 'Your next project starts here' : collection === 'team' ? 'A space for your team’s projects' : collection === 'exports' ? 'Your finished exports will appear here' : 'Your recordings start here' }}</h2><p>{{ search || filter === 'ready' ? 'Try a different search or show everything in this collection.' : collection === 'mine' ? 'Open a recording, build your edit, and save a project to return to it later.' : collection === 'team' ? 'Projects saved by other teammates appear here. View their work or make a separate copy.' : collection === 'exports' ? 'Export a saved project from the editor to create a video or audio file.' : 'Record Program in Studio. Completed recordings appear here, ready to edit.' }}</p><button v-if="search || filter === 'ready'" class="clip-button" @click="search = ''; filter = 'all'">Clear filters</button><RouterLink v-else-if="collection !== 'recordings'" to="/recordings" class="clip-button">Browse recordings<ArrowUpRight :size="14" /></RouterLink></div>
          <div v-else-if="collection === 'recordings'" class="library-cards" :class="`library-view-${view}`">
            <article v-for="recording in recordings" :key="recording.id" class="library-card library-recording" data-testid="recording-card" :data-recording-id="recording.id">
              <RouterLink v-if="recording.status === 'complete'" :to="editorUrl(recording.id, undefined, true)" class="library-card-preview clips-recording-open" :aria-label="`Edit recording ${recording.name}`"><RecordingThumbnail :recording="recording" playable /></RouterLink><div v-else class="library-card-preview"><RecordingThumbnail :recording="recording" /></div>
              <div class="library-card-details"><div class="library-card-title"><h2><RouterLink v-if="recording.status === 'complete'" :to="editorUrl(recording.id)">{{ recording.name }}</RouterLink><span v-else>{{ recording.name }}</span></h2><LibraryActions v-if="recordingActions(recording).length" :label="`Actions for recording ${recording.name}`" :actions="recordingActions(recording)" /></div><div class="library-card-summary"><span :title="fullDate(recording.createdAt)">{{ date(recording.createdAt) }}</span><i />{{ size(recording.bytes) }}<span v-if="recording.width && recording.height" class="library-resolution">{{ recording.width }} × {{ recording.height }}</span></div><p v-if="recording.error" class="library-card-error">{{ recording.error }}</p><div class="library-card-footer"><span class="clips-status" :class="`clips-status-${recording.status}`"><i />{{ status(recording.status) }}</span><a v-if="recording.status === 'complete'" :href="clipsApi.original(recording.id)" class="clip-icon-button" :aria-label="`Download original ${recording.name}`" title="Download original"><Download :size="15" /></a><button v-else-if="['interrupted', 'error'].includes(recording.status) && identity.can('*', 'author')" class="clip-link" :disabled="!!recovering" @click="recover(recording.id)">{{ recovering === recording.id ? 'Recovering…' : 'Recover' }}</button></div></div>
            </article>
          </div>
          <div v-else-if="collection === 'mine' || collection === 'team'" class="library-cards" :class="`library-view-${view}`">
            <article v-for="draft in projects" :key="draft.id" class="library-card library-project" data-testid="project-card" :data-draft-id="draft.id">
              <RouterLink :to="editorUrl(draft.recordingId, draft.id)" class="library-card-preview clips-recording-open" :aria-label="`${draft.canEdit ? 'Edit' : 'View'} project ${draft.name}`"><RecordingThumbnail v-if="recordingFor(draft.recordingId)" :recording="recordingFor(draft.recordingId)!" /><span v-else class="library-no-preview"><Film :size="27" /></span><span class="library-project-format">{{ draft.format }}</span><span class="clip-thumbnail-duration library-output-duration">{{ projectDuration(draft) }}</span></RouterLink>
              <div class="library-card-details"><div class="library-card-title"><h2><RouterLink :to="editorUrl(draft.recordingId, draft.id)">{{ draft.name }}</RouterLink></h2><LibraryActions :label="`Actions for project ${draft.name}`" :actions="projectActions(draft)" /></div><div class="library-card-summary"><span :title="fullDate(draft.updatedAt)">Edited {{ date(draft.updatedAt) }}</span><i />{{ projectDuration(draft) }}</div><div class="library-card-footer"><span class="library-owner"><PersonAvatar :avatar="people.avatarOf(draft.ownerId, draft.ownerName)" :size="19" /><span>{{ draft.ownerId === identity.me?.id ? 'You' : draft.ownerName }}</span></span><span class="library-project-access"><Check v-if="draft.canEdit" :size="11" />{{ draft.canEdit ? 'Saved project' : 'View or copy' }}</span></div></div>
            </article>
          </div>
          <div v-else class="library-cards" :class="`library-view-${view}`"><article v-for="job in exports" :key="job.id" class="library-card library-export" :style="job.id === focusedExportId ? { borderColor: 'var(--accent)' } : undefined" data-testid="export-card" :data-export-id="job.id">
            <a v-if="job.status === 'complete'" :href="clipsApi.download(job.id)" class="library-card-preview clips-recording-open" :aria-label="`Download ${exportLabel(job)} ${job.name}`"><span v-if="audioExport(exportOptions(job).container)" class="library-no-preview"><Music2 :size="32" :stroke-width="1.2" /></span><RecordingThumbnail v-else-if="recordingFor(job.recordingId)" :recording="recordingFor(job.recordingId)!" /><span v-else class="library-no-preview"><Film :size="27" /></span><span class="library-export-file">{{ exportLabel(job) }} <Download :size="12" /></span><span class="clip-thumbnail-duration library-output-duration">{{ projectDuration(job.settings) }}</span></a>
            <div v-else class="library-card-preview"><span v-if="audioExport(exportOptions(job).container)" class="library-no-preview"><Music2 :size="32" :stroke-width="1.2" /></span><RecordingThumbnail v-else-if="recordingFor(job.recordingId)" :recording="recordingFor(job.recordingId)!" /><span v-else class="library-no-preview"><Film :size="27" /></span><span class="library-export-file">{{ exportLabel(job) }}</span><span class="clip-thumbnail-duration library-output-duration">{{ projectDuration(job.settings) }}</span></div>
            <div class="library-card-details"><div class="library-card-title"><label v-if="identity.me?.isAdmin || job.ownerId === identity.me?.id" class="library-export-selection" :title="`Select ${job.name}`"><input type="checkbox" :checked="selectedExportIds.includes(job.id)" :disabled="deletingExports" :aria-label="`Select export ${job.name}`" @change="toggleExportSelection(job.id)" /></label><h2>{{ job.name }}</h2><a v-if="job.status === 'complete'" :href="clipsApi.download(job.id)" class="clip-icon-button" :aria-label="`Download export ${job.name}`" :title="`Download ${exportLabel(job)}`"><Download :size="16" /></a><button v-else-if="job.canCancel && isActive(job)" class="clip-icon-button" :disabled="!!cancelling" :aria-label="`Cancel export ${job.name}`" title="Cancel export" @click="cancelExport(job)"><X :size="15" /></button><LibraryActions v-if="exportActions(job).length" :label="`Actions for export ${job.name}`" :actions="exportActions(job)" /></div><div class="library-card-summary"><span>{{ exportLabel(job) }} · {{ audioExport(exportOptions(job).container) ? 'Audio' : exportOptions(job).resolution }}</span><i /><span>{{ date(job.createdAt) }}</span><i />{{ projectDuration(job.settings) }}<span v-if="job.status === 'complete'">· {{ size(job.bytes) }}</span></div><div v-if="job.status === 'exporting'" class="library-export-progress" role="progressbar" :aria-label="`Export progress ${job.name}`" :aria-valuenow="Math.round(job.progress * 100)" aria-valuemin="0" aria-valuemax="100"><span :style="{ width: `${Math.max(0, Math.min(100, job.progress * 100))}%` }" /></div><p v-if="job.status === 'waiting-live'" class="library-card-summary">{{ job.waitMessage || workspace?.blockReason }}</p><p v-if="job.error" class="library-card-error">{{ job.error }}</p><div class="library-card-footer"><span class="library-export-status" :class="`library-export-status-${job.status}`"><SkeletonIndicator v-if="isActive(job)" /><Check v-else-if="job.status === 'complete'" :size="12" />{{ exportStatus(job) }}</span><RouterLink v-if="workspace?.drafts.some(draft => draft.id === job.draftId)" :to="editorUrl(job.recordingId, job.draftId)" class="library-open-project" :aria-label="`Open project for ${job.name}`" title="Open source project"><ArrowUpRight :size="14" /></RouterLink></div></div>
          </article></div>
          <footer v-if="visibleCount" class="library-results-footer"><span>{{ visibleCount }} {{ collection === 'recordings' ? 'recordings' : collection === 'exports' ? 'exports' : 'projects' }}{{ visibleCount !== totalCount ? ` of ${totalCount}` : '' }}</span><span><ShieldCheck :size="12" />Edits leave originals unchanged</span></footer>
        </div>
      </section>
    </div>
    <Dialog v-model:open="newProjectOpen">
      <DialogContent class="library-picker" :show-close-button="false" @open-auto-focus="focusProjectSearch">
        <div class="library-picker-heading"><div><DialogTitle class="library-picker-title">Start a project</DialogTitle><DialogDescription class="library-picker-description">Choose a recording to open in the editor. Your original stays untouched.</DialogDescription></div><DialogClose class="clip-icon-button library-picker-close" aria-label="Close recording picker"><X :size="17" /></DialogClose></div>
        <label data-field-group class="library-search library-picker-search"><Search :size="15" /><input ref="newProjectField" v-model="newProjectSearch" aria-label="Find a recording for your project" placeholder="Find a recording…" /></label>
        <div class="library-picker-recordings"><RouterLink v-for="recording in availableRecordings" :key="recording.id" :to="editorUrl(recording.id)" class="library-picker-recording" @click="newProjectOpen = false"><RecordingThumbnail :recording="recording" /><span><strong>{{ recording.name }}</strong><small>{{ date(recording.createdAt) }} · {{ duration(recording.durationMs) }}</small></span><ArrowUpRight :size="15" /></RouterLink><p v-if="!availableRecordings.length" class="library-picker-no-results">No matching recordings. Try another name.</p></div>
      </DialogContent>
    </Dialog>
    <Dialog v-model:open="storageOpen">
      <DialogContent class="library-picker library-storage-dialog" :show-close-button="false">
        <div class="library-picker-heading"><div><DialogTitle class="library-picker-title">Recording storage</DialogTitle><DialogDescription class="library-picker-description">Originals are saved on this station.</DialogDescription></div><DialogClose class="clip-icon-button library-picker-close" aria-label="Close storage details"><X :size="17" /></DialogClose></div>
        <LoadingSkeleton v-if="storageLoading" label="Finding the recording folder" class="library-storage-skeleton"><Skeleton width="35%" :height="10" /><Skeleton :height="38" :radius="6" /><Skeleton width="86%" :height="10" /><Skeleton width="62%" :height="10" /></LoadingSkeleton>
        <Notice v-else-if="storageError" class="library-storage-message" :message="storageError" />
        <template v-else><div class="library-storage-location"><span>Recording folder</span><code>{{ storagePath }}</code><button class="clip-button" @click="copyStoragePath"><Copy :size="13" />Copy path</button></div>
          <p class="library-storage-help">To change it, close Lumen, move the entire station folder to the new location, set <code>LUMEN_DATA_DIR</code> to that folder’s full path, then reopen Lumen. Keep the folder structure together so saved projects still find their recordings.</p>
          <small class="library-storage-station">Station folder: {{ stationPath }}<br />Recovery backups: {{ backupPath }}</small>
        </template>
      </DialogContent>
    </Dialog>
  </main>
</template>
