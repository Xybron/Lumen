<script setup lang="ts">
import { keyName, keys as keyLabel } from '@/lib/platform-keys';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import SegmentedMeter from '@/components/audio/SegmentedMeter.vue';
import MusicMiniPlayer from '@/components/dashboard/MusicMiniPlayer.vue';
import { computed, nextTick, onActivated, onDeactivated, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { useResizeObserver } from '@vueuse/core';
import { hasKeyboardPopup } from '@/lib/keyboard-scope';
import { VueDraggable } from 'vue-draggable-plus';
import { ArrowLeft, ArrowRightLeft, Plus, Copy, Trash2, Layers, Camera, Monitor,
  Mic, Image, Images, Film, Music2, Presentation, Lock, Volume2, VolumeX,
  ChevronRight, Headphones, CircleHelp, RotateCcw, Play, Pause, Repeat, SkipForward, PanelRightClose, PanelRightOpen, PanelLeftClose, PanelLeftOpen, Maximize2, Minimize2, AlertCircle, Search, X, LayoutGrid, List, Keyboard, Settings2, GripVertical } from 'lucide-vue-next';
import { LoadingSkeleton, Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import LoginGate from '@/components/shell/LoginGate.vue';
import WorkspaceHeader from '@/components/shell/WorkspaceHeader.vue';
import ProductionStatusBar from '@/components/studio/ProductionStatusBar.vue';
import StudioMonitorPanel from '@/components/studio/StudioMonitorPanel.vue';
import StudioMonitor from '@/components/studio/StudioMonitor.vue';
import SceneThumbnail from '@/components/studio/SceneThumbnail.vue';
import SourceDialog from '@/components/studio/SourceDialog.vue';
import StudioInspector from '@/components/studio/StudioInspector.vue';
import StudioPropertyInput from '@/components/studio/StudioPropertyInput.vue';
import StudioCanvas from '@/components/studio/StudioCanvas.vue';
import StudioLayersPanel from '@/components/studio/StudioLayersPanel.vue';
import SceneShortcutsDialog from '@/components/studio/SceneShortcutsDialog.vue';
import SceneTemplateDialog from '@/components/studio/SceneTemplateDialog.vue';
import SceneContextMenu from '@/components/studio/SceneContextMenu.vue';
import SceneProgramLinks from '@/components/studio/SceneProgramLinks.vue';
import SceneScreenTags from '@/components/studio/SceneScreenTags.vue';
import ScenePinnedStatus from '@/components/studio/ScenePinnedStatus.vue';
import { sceneLinkOptions, sceneProgramLinks } from '@/lib/studio/channel-program';
import { sceneScreens } from '@/lib/studio/pinned-edits';
import OutputAudioControl from '@/components/studio/OutputAudioControl.vue';
import OutputsSummary from '@/components/studio/OutputsSummary.vue';
import { useOutputsStore } from '@/stores/outputs';
import { useStudioStore } from '@/stores/studio';
import { useBroadcastStore } from '@/stores/broadcast';
import { useIdentityStore } from '@/stores/identity';
import { launchWaitsFor } from '@/router';
import { useContentStore } from '@/stores/content';
import { studioApi } from '@/lib/studio/api';
import { useAnimationPreview } from '@/composables/useAnimationPreview';
import { useStudioTransitions } from '@/composables/useStudioTransitions';
import { useStudioHistoryShortcuts } from '@/composables/useStudioHistoryShortcuts';
import { useConfirmation } from '@/composables/useConfirmation';
import { useAppFullscreen } from '@/composables/useAppFullscreen';
import { useDragEdgeScroll } from '@/composables/useDragEdgeScroll';
import { animationTotalMs } from '@/lib/studio/animation';
import { sceneShortcutSurfaceBlocked } from '@/lib/studio/scene-shortcuts';
import { describeMainAudioStatus } from '@/lib/studio/main-audio-status';
import { soundName } from '@/lib/studio/input-sound';
import { audioMeterPercent } from '@/lib/studio/audio-meter';
import { canOpenPrivacySettings, openMicrophoneSettings, privacySettingsLabel } from '@/lib/studio/media-access';
import { mediaReturnPath } from '@/lib/media-navigation';
import { useWorkflows } from '@/lib/workflow-client';
import { sceneNeeded } from '@/lib/workflow-words';
import type { StudioSource, StudioScene } from '../../../shared/production';
import '@/styles/studio.css';
import '@/styles/workspaces.css';
import { Notice } from '@/components/ui/notice';

const studio = useStudioStore(), identity = useIdentityStore(), content = useContentStore(), router = useRouter();
const { workflows } = useWorkflows();
const platform = navigator.platform;
const programLinks = computed(() => sceneProgramLinks(studio.state, content.channels));
const pinnedScreens = computed(() => sceneScreens(studio.state, !!studio.saving));
async function linkScene(scene: StudioScene, channelId: string, link: boolean) {
  const channel = content.channels.find(item => item.id === channelId)?.name ?? 'This channel';
  try {
    await studio.linkChannelScene(channelId, link ? scene.id : null);
    toast.success(link ? `${channel}’s Send to Program now sends ${scene.name}.` : `${channel}’s Send to Program picks its scene automatically again.`);
  } catch { /* Reported by the store. */ }
}
const broadcast = useBroadcastStore();
const route = useRoute(), outputs = useOutputsStore();
const mediaReturn = computed(() => mediaReturnPath(route.query));
const mediaOutputId = ref<string | null>(null);
const motion = useAnimationPreview();
const { confirmAction } = useConfirmation();
const { fadeDurationInput, setFadeDuration, take, canTake, willMorph, fadeTitle } = useStudioTransitions();
const canOperate = computed(() => identity.can('*', 'author'));
const sourceOpen = ref(false), guideOpen = ref(false);
const propertiesSourceId = ref<string | null>(null);
function addSourceDialog() { propertiesSourceId.value = null; sourceOpen.value = true; }
function editSourceDialog(source: StudioSource) { propertiesSourceId.value = source.id; sourceOpen.value = true; }
const sceneShortcutsOpen = ref(false);
const sceneTemplatesOpen = ref(false);
// Kept alive behind other workspaces: undo belongs to the visible Studio only.
useStudioHistoryShortcuts(() => route.name === 'studio' && !sourceOpen.value && !guideOpen.value && !sceneTemplatesOpen.value);
const { isFullscreen, isSupported: fullscreenSupported, toggle: toggleNativeFullscreen } = useAppFullscreen();
async function toggleFullscreen() {
  try { await toggleNativeFullscreen(); }
  catch { toast.error('Fullscreen is unavailable in this window. Try opening Lumen in a browser window.'); }
}
const scenesToggle = ref<HTMLButtonElement | null>(null);
const sceneSearch = ref('');
const sceneView = ref<'thumbnails' | 'list'>((() => {
  try { return localStorage.getItem('lumen.studio.scene-view') === 'list' ? 'list' : 'thumbnails'; } catch { return 'thumbnails'; }
})());
watch(sceneView, view => {
  try { localStorage.setItem('lumen.studio.scene-view', view); } catch { /* Optional layout preference. */ }
});
const filteredScenes = computed(() => {
  const query = sceneSearch.value.trim().toLocaleLowerCase();
  return studio.state?.scenes.filter(scene => !query || scene.name.toLocaleLowerCase().includes(query)) ?? [];
});
function sceneNumber(id: string) { return String((studio.state?.scenes.findIndex(scene => scene.id === id) ?? -1) + 1).padStart(2, '0'); }
const sceneOrderSaving = ref(false), sceneOrderMessage = ref(''), draggingSceneId = ref<string | null>(null);
const sceneEdgeScroll = useDragEdgeScroll();
let dragSceneOrder: string[] = [], suppressSceneClickUntil = 0;
function selectScene(id: string) {
  if (draggingSceneId.value || performance.now() < suppressSceneClickUntil) return;
  run(studio.selectScene(id));
}
async function moveScene(id: string, targetId: string, placement: 'before' | 'after') {
  if (!canOperate.value || sceneOrderSaving.value || id === targetId) return;
  sceneOrderSaving.value = true;
  sceneOrderMessage.value = '';
  try {
    await studio.reorderScene(id, targetId, placement);
    const scenes = studio.state?.scenes ?? [], position = scenes.findIndex(scene => scene.id === id);
    if (position >= 0) sceneOrderMessage.value = `Moved ${scenes[position].name} to position ${position + 1} of ${scenes.length}.`;
    await nextTick();
    document.querySelector<HTMLButtonElement>(`.scene-card[data-scene-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  } catch { /* The store reports save errors and restores the saved order. */ }
  finally { sceneOrderSaving.value = false; }
}
function startSceneDrag(event: { item: HTMLElement; from: HTMLElement; originalEvent?: MouseEvent | TouchEvent }) {
  dragSceneOrder = filteredScenes.value.map(scene => scene.id);
  draggingSceneId.value = event.item.dataset.sceneId ?? null;
  sceneEdgeScroll.start(event.from, event.originalEvent);
}
function endSceneDrag(event: { oldDraggableIndex?: number; newDraggableIndex?: number }) {
  sceneEdgeScroll.stop();
  const id = draggingSceneId.value, oldIndex = event.oldDraggableIndex, newIndex = event.newDraggableIndex;
  draggingSceneId.value = null;
  // A completed drag is never a Preview selection, including touch's click.
  suppressSceneClickUntil = performance.now() + 300;
  if (id && oldIndex !== undefined && newIndex !== undefined && oldIndex !== newIndex) {
    const targetId = dragSceneOrder[newIndex];
    if (targetId) void moveScene(id, targetId, oldIndex < newIndex ? 'after' : 'before');
  }
  dragSceneOrder = [];
}
function moveSceneToEdge(id: string, edge: 'top' | 'bottom') {
  const scenes = studio.state?.scenes ?? [], target = edge === 'top' ? scenes[0] : scenes[scenes.length - 1];
  if (target) void moveScene(id, target.id, edge === 'top' ? 'before' : 'after');
}
const renameSceneOpen = ref(false), renameSceneId = ref<string | null>(null), sceneNameDraft = ref(''), sceneRenameSaving = ref(false);
function renameScene(scene: StudioScene) {
  renameSceneId.value = scene.id;
  sceneNameDraft.value = scene.name;
  renameSceneOpen.value = true;
}
async function saveSceneName() {
  const id = renameSceneId.value, name = sceneNameDraft.value.trim();
  if (!id || !name || !canOperate.value || sceneRenameSaving.value) return;
  sceneRenameSaving.value = true;
  try { await studio.updateScene({ name }, id); renameSceneOpen.value = false; }
  catch { /* Keep the draft open; the store reports the error. */ }
  finally { sceneRenameSaving.value = false; }
}
async function showSceneSettings(id: string) {
  try {
    await studio.selectScene(id);
    studio.selectedLayerId = null;
    inspectorCollapsed.value = false;
    await nextTick();
    const field = document.querySelector<HTMLInputElement>('#studio-inspector input');
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'nearest' });
  } catch { /* The store reports selection errors. */ }
}
function sceneOrderKey(event: KeyboardEvent, id: string) {
  if (!event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  if (event.repeat || draggingSceneId.value) return;
  const index = filteredScenes.value.findIndex(scene => scene.id === id), step = event.key === 'ArrowUp' ? -1 : 1;
  const target = filteredScenes.value[index + step];
  if (target) void moveScene(id, target.id, step < 0 ? 'before' : 'after');
}
const scenesCollapsed = ref((() => {
  try { return localStorage.getItem('lumen.studio.scenes-collapsed') === 'true'; } catch { return false; }
})());
watch(scenesCollapsed, collapsed => {
  try { localStorage.setItem('lumen.studio.scenes-collapsed', String(collapsed)); } catch { /* Optional layout preference. */ }
});
async function collapseScenes() {
  scenesCollapsed.value = true;
  await nextTick();
  scenesToggle.value?.focus({ preventScroll: true });
}
const studioHeader = ref<InstanceType<typeof WorkspaceHeader> | null>(null), headerHeight = ref(68);
const statusBar = ref<InstanceType<typeof ProductionStatusBar> | null>(null), statusHeight = ref(44);
const emit = defineEmits<{ 'status-height': [height: number] }>();
useResizeObserver(statusBar, entries => {
  const entry = entries[0];
  if (entry && entry.target.getBoundingClientRect().height > 0) {
    statusHeight.value = entry.target.getBoundingClientRect().height;
    emit('status-height', statusHeight.value);
  }
});
useResizeObserver(studioHeader, entries => { const entry = entries[0]; if (entry) headerHeight.value = entry.target.getBoundingClientRect().height; });
const engineDiagnostics = ref(''), diagnosticsLoading = ref(false);
const engineError = computed(() => {
  const message = studio.status.error?.replace(/\u001b\[[0-9;]*m/g, '').trim() ?? '';
  return /page\.goto|net::ERR_|Call log:|browserType\./.test(message)
    ? 'The production engine could not connect to Lumen. Try starting it again.' : message;
});
async function showEngineDiagnostics(event: Event) {
  if (!(event.target as HTMLDetailsElement).open) return;
  diagnosticsLoading.value = true;
  try { engineDiagnostics.value = JSON.stringify(await studioApi.diagnostics(), null, 2); }
  catch { engineDiagnostics.value = 'Details are unavailable. Check the station connection and try again.'; }
  finally { diagnosticsLoading.value = false; }
}
const inspectorToggle = ref<HTMLButtonElement | null>(null);
const inspectorCollapsed = ref((() => {
  try { const saved = localStorage.getItem('lumen.studio.inspector-collapsed'); if (saved !== null) return saved === 'true'; } catch { /* Optional layout preference. */ }
  return window.matchMedia('(max-width: 1050px)').matches;
})());
watch(inspectorCollapsed, value => {
  try { localStorage.setItem('lumen.studio.inspector-collapsed', String(value)); } catch { /* Optional layout preference. */ }
});
async function collapseInspector() {
  inspectorCollapsed.value = true;
  await nextTick();
  inspectorToggle.value?.focus({ preventScroll: true });
}
async function inspectLayer() {
  inspectorCollapsed.value = false;
  await nextTick();
  const name = document.querySelector<HTMLInputElement>('[data-inspector-layer-name]');
  name?.focus({ preventScroll: true });
  name?.select();
}
const monitorAudio = ref(false), programReady = ref(false), programAudioReady = ref(false);
const monitorLabel = computed(() => !monitorAudio.value ? 'Monitor' : !programReady.value ? 'Connecting…' : !programAudioReady.value ? 'Waiting for audio…' : 'Listening');
const engineRunning = computed(() => studio.status.state === 'running');
const recording = computed(() => studio.status.recording);
const selected = computed(() => studio.selectedScene);
const sceneAnimationDuration = computed(() => animationTotalMs(selected.value));
const scenePreviewPlaying = computed(() => motion.playing.value && motion.sceneId.value === selected.value?.id && motion.layerId.value === null);
function previewSceneAnimations() {
  if (!selected.value || !sceneAnimationDuration.value) return;
  motion.setOverride(null);
  if (scenePreviewPlaying.value) motion.pause();
  else motion.play(selected.value.id, null, sceneAnimationDuration.value);
}
function textOnly(source: StudioSource) {
  return source.kind === 'channel' && ['scripture', 'lyrics'].includes(content.channels.find(channel => channel.id === source.channelId)?.kind ?? '');
}
const audioSources = computed(() => studio.state?.sources.filter(source => !['image', 'slideshow'].includes(source.kind) && !textOnly(source)) ?? []);
const mainAudio = computed(() => studio.state?.sources.find(source => source.id === studio.state?.mainAudioSourceId));
const textOnlyMain = computed(() => !!mainAudio.value && textOnly(mainAudio.value));
const mainAudioBadge = computed(() => mainAudio.value ? describeMainAudioStatus(mainAudio.value, studio.status.state,
  studio.status.sources[mainAudio.value.id], studio.status.sourceErrors[mainAudio.value.id], textOnlyMain.value) : null);
const cameraAudioOff = computed(() => !!mainAudio.value && mainAudio.value.kind === 'camera' &&
  studio.connectedSources.includes(mainAudio.value.id) &&
  !studio.sourceStream(mainAudio.value.id)?.getAudioTracks().some(track => track.readyState === 'live'));
const audioSetupMessage = computed(() => {
  // With no audio inputs there is nothing to set as Main yet; the empty hint asks for one first.
  if (!audioSources.value.length) return '';
  if (!studio.state?.mainAudioSourceId) return 'For spoken audio in recordings and streams, set a microphone or audio-enabled camera as Main.';
  if (textOnlyMain.value) return '';
  if (cameraAudioOff.value) return 'This camera is connected without audio. Enable Include audio in Camera settings, or set a microphone as Main.';
  if (!engineRunning.value) return 'Start the engine to check sound before recording or streaming.';
  if (mainAudioBadge.value?.state === 'muted') return 'Main is muted. Unmute it to send sound to recordings and streams.';
  if (mainAudioBadge.value?.state === 'disconnected' || mainAudioBadge.value?.state === 'error') return '';
  if (studio.state.masterMuted || studio.state.masterVolume <= 0) return 'Output is muted. Unmute it to send sound to recordings and streams.';
  return '';
});
function mainAudioUnavailable(source: StudioSource) {
  return source.id === studio.state?.mainAudioSourceId && engineRunning.value
    && ['missing', 'error'].includes(studio.status.sources[source.id] ?? 'missing');
}
/** The device a camera or microphone really hears, unless its name already says so. */
function microphoneOf(source: StudioSource) {
  const microphone = studio.microphones[source.id];
  return microphone !== soundName(source.name) ? microphone : '';
}
function setMainAudio(sourceId: string | null) {
  if (studio.saving || (sourceId && !audioSources.value.some(source => source.id === sourceId))) return;
  run(studio.setMainAudio(sourceId));
}
const icons = { camera: Camera, screen: Monitor, microphone: Mic, image: Image, slideshow: Images, video: Film, audio: Music2, channel: Presentation };
const liveEdited = computed(() => selected.value?.id === studio.state?.program?.id && JSON.stringify(selected.value) !== JSON.stringify(studio.state?.program));

async function init() { void content.ensureLoaded(); void studio.refreshRecordings(); await studio.ensureLoaded(); }
onMounted(async () => { await identity.ensureLoaded(); if (identity.isAuthenticated) await init(); });
watch(() => identity.isAuthenticated, value => { if (value && identity.ready) void init(); });
// Whoever signs in after someone signed out here did not choose Studio. If it is
// closed to them, the sign-in form stays until their own page replaces it. A
// remembered sign-in that had already ended (not yet `ready`) is not a sign-out.
let signedOutHere = false;
watch(() => identity.ready && identity.isAuthenticated, async signedIn => {
  const nextPerson = signedIn && signedOutHere;
  signedOutHere = !signedIn;
  if (!nextPerson || canOperate.value) return;
  launchWaitsFor.value = 'page';
  await router.replace(identity.home).catch(() => { /* Studio explains why it is closed. */ });
  launchWaitsFor.value = null;
});
let returningToStudio = false;
onDeactivated(() => {
  returningToStudio = true;
  monitorAudio.value = false;
  motion.stop(); motion.setOverride(null);
  sourceOpen.value = guideOpen.value = sceneShortcutsOpen.value = false;
  renameSceneOpen.value = false;
});
onActivated(() => {
  if (returningToStudio && identity.isAuthenticated) void init();
  returningToStudio = false;
});

let resolvingMediaLocation = false;
async function openMediaLocation() {
  if (resolvingMediaLocation || route.name !== 'studio' || !identity.ready || !identity.isAuthenticated || !canOperate.value || studio.loading || !studio.state) return;
  const sourceId = typeof route.query.source === 'string' ? route.query.source : null;
  const sceneId = typeof route.query.scene === 'string' ? route.query.scene : null;
  const layerId = typeof route.query.layer === 'string' ? route.query.layer : null;
  const outputId = typeof route.query.output === 'string' ? route.query.output : null;
  if (!sourceId && !sceneId && !layerId && !outputId) return;
  resolvingMediaLocation = true;
  const location = route.fullPath;
  try {
    mediaOutputId.value = null;
    if (sourceId) {
      const source = studio.state.sources.find(item => item.id === sourceId);
      if (source) editSourceDialog(source);
      else toast.error('This source no longer exists. Refresh its usage in Media.');
    } else if (sceneId) {
      const scene = studio.state.scenes.find(item => item.id === sceneId);
      const layer = scene?.layers.find(item => item.id === layerId);
      if (!scene || (layerId && !layer)) toast.error('This scene or layer no longer exists. Refresh its usage in Media.');
      else {
        // Selecting Preview does not Take, clear, or change committed Program
        // and pinned-output snapshots. The image is edited in its saved scene.
        if (studio.selectedScene?.id !== sceneId) await studio.selectScene(sceneId);
        if (route.fullPath !== location) return;
        studio.selectedLayerId = layer?.id ?? null;
        scenesCollapsed.value = false;
        sceneSearch.value = '';
        await inspectLayer();
      }
    } else if (outputId) {
      const output = studio.state.outputs.find(item => item.id === outputId);
      if (outputId !== 'program' && !output) toast.error('This output no longer exists. Refresh its usage in Media.');
      else {
        mediaOutputId.value = outputId;
        await nextTick();
        const target = outputId === 'program' ? document.querySelector<HTMLElement>('.program-panel button') : null;
        target?.scrollIntoView({ block: 'center' });
        target?.focus({ preventScroll: true });
      }
    }
    if (route.fullPath !== location) return;
    const { source: _source, scene: _scene, layer: _layer, output: _output, ...query } = route.query;
    await router.replace({ path: '/studio', query: { ...query, returnTo: mediaReturn.value ?? '/media' } });
    if (outputId && outputId !== 'program' && studio.state?.outputs.some(output => output.id === outputId)) outputs.show(outputId);
  } catch { /* Studio mutations report the error; keep the saved output intact. */ }
  finally {
    resolvingMediaLocation = false;
    if (route.fullPath !== location) void nextTick(openMediaLocation);
  }
}
watch([() => route.fullPath, () => studio.loading, () => studio.state?.revision, canOperate, () => identity.ready], () => { void openMediaLocation(); }, { immediate: true, flush: 'post' });

function run(promise: Promise<unknown>) { void promise.catch(() => {}); }
function value(e: Event) { return (e.target as HTMLInputElement).value; }
function db(volume: number) { return volume <= 0 ? '−∞' : (20 * Math.log10(volume)).toFixed(1); }
function isLive(scene: StudioScene) { return studio.state?.program?.id === scene.id; }
// Update scene for screens that keep a copy of the scene in Preview.
function updatePinned(outputIds: string[]) {
  const sceneId = selected.value?.id;
  if (sceneId && canOperate.value) for (const outputId of outputIds) run(studio.command({ type: 'route', outputId, sceneId }));
}
async function deleteScene(scene = selected.value) {
  if (!scene || !canOperate.value) return;
  const { id, name } = scene;
  if (!await confirmAction({
    title: 'Delete scene?',
    items: [{ name, description: 'Studio scene', kind: 'scene' }],
    description: `This scene will be removed from Studio. ${sceneNeeded(id, workflows.value, content.channels)}`.trim(),
    note: 'Committed live outputs will keep their current picture.',
    confirmLabel: 'Delete scene',
    tone: 'danger',
  })) return;
  if (canOperate.value && studio.state?.scenes.some(scene => scene.id === id)) run(studio.removeScene(id));
}
async function deleteSource(source: StudioSource) {
  if (!canOperate.value) return;
  const { id, name } = source;
  const programUsesSource = !!studio.state?.program?.layers.some(layer => layer.sourceId === id);
  const pinnedOutputs = studio.state?.outputs.filter(output => output.scene?.layers.some(layer => layer.sourceId === id)).map(output => output.name) ?? [];
  const livePlaces = [...(programUsesSource ? ['Program'] : []), ...pinnedOutputs];
  const isMainAudio = studio.state?.mainAudioSourceId === id;
  const clearsProgram = programUsesSource && studio.state?.program?.layers.every(layer => layer.sourceId === id);
  const liveNote = livePlaces.length ? engineRunning.value
    ? clearsProgram ? 'Program will go blank immediately.' : 'The affected live picture will change immediately.'
    : 'The saved output picture will change.' : '';
  if (!await confirmAction({
    title: livePlaces.length ? 'Remove source from output?' : 'Remove source?',
    items: [{ name, description: 'Studio source', kind: 'source' }],
    description: `This source will be removed from Sources and all scenes${livePlaces.length ? `, including ${livePlaces.join(' and ')}` : ''}.`,
    warning: liveNote || isMainAudio ? { title: livePlaces.length ? 'Used by output' : 'Main audio source', description: [liveNote, isMainAudio ? 'Main audio will be cleared.' : ''].filter(Boolean).join(' ') } : undefined,
    confirmLabel: livePlaces.length && engineRunning.value ? 'Remove from live & delete' : 'Remove source',
    tone: 'danger',
  })) return;
  if (canOperate.value && studio.state?.sources.some(input => input.id === id)) run(studio.removeSource(id));
}
async function clearProgram() {
  if (!canOperate.value || !studio.state?.program) return;
  if (!await confirmAction({
    title: 'Clear Program?',
    description: 'Program and outputs following it will show a blank picture.',
    note: 'Pinned outputs keep their own picture. Your saved sources remain available.',
    confirmLabel: 'Clear Program',
    tone: 'danger',
  })) return;
  if (canOperate.value && studio.state?.program) run(studio.command({ type: 'clear-program' }));
}
async function connect(source: StudioSource) { try { await studio.connectSource(source); } catch (e) { toast.error((e as Error).message); } }
function updateAudio(source: StudioSource, patch: Partial<StudioSource['audio']>, liveKey?: string) {
  const wasMain = source.id === studio.state?.mainAudioSourceId;
  run(studio.edit(draft => {
    // Main can change on another controller while this edit is queued. Never
    // unmute the former main feed or restore an older audio object over it.
    if (wasMain && draft.mainAudioSourceId !== source.id) return;
    const current = draft.sources.find(input => input.id === source.id);
    if (current) Object.assign(current.audio, patch);
  }, liveKey));
}
function playback(source: StudioSource, restart = false) {
  const current = source.playback ?? { paused: false, restart: 0 };
  run(studio.updateSource(source.id, { playback: restart ? { ...current, paused: false, restart: current.restart + 1 } : { ...current, paused: !current.paused } }));
}
function canUseLayerClipboard(key: string, target: Element | null) {
  if (!canOperate.value) return false;
  if (sceneShortcutSurfaceBlocked(target, document, motion.elapsedMs.value !== null) ||
    document.querySelector('.studio-canvas.is-interacting') ||
    document.fullscreenElement?.classList.contains('monitor-panel') ||
    (key === 'c' && window.getSelection()?.toString())) return false;
  return key === 'c' ? !!studio.selectedLayer : !!studio.selectedScene && studio.canPasteLayer;
}
function useLayerClipboard(key: string) {
  run(key === 'c' ? studio.copyLayer(studio.selectedLayer!.id) : studio.pasteLayer());
}
function clipboardKeydown(event: KeyboardEvent) {
  const key = event.key.toLowerCase();
  if (event.defaultPrevented || event.isComposing ||
    !(event.ctrlKey || event.metaKey) || (event.ctrlKey && event.metaKey) || event.altKey || event.shiftKey ||
    !['c', 'v'].includes(key) || !canUseLayerClipboard(key, event.target instanceof Element ? event.target : null)) return;
  event.preventDefault(); event.stopPropagation();
  if (!event.repeat) useLayerClipboard(key);
}
function clipboardEvent(event: ClipboardEvent) {
  // Desktop Edit-menu actions can arrive without a keydown. Keep them local
  // to scene editing; text fields still use the normal system clipboard.
  const key = event.type === 'copy' ? 'c' : 'v';
  if (event.defaultPrevented || !canUseLayerClipboard(key, event.target instanceof Element ? event.target : null)) return;
  event.preventDefault(); event.stopPropagation();
  useLayerClipboard(key);
}
function keydown(e: KeyboardEvent) {
  if (route.name !== 'studio') return;
  if (document.fullscreenElement?.classList.contains('monitor-panel')) return;
  const target = e.target instanceof Element ? e.target : null;
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
    target?.closest('input, textarea, select, a, summary, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="menuitem"]') ||
    hasKeyboardPopup() || sourceOpen.value || guideOpen.value || sceneTemplatesOpen.value) return;
  const button = target?.closest('button');
  // Scene and transition controls keep the Studio shortcuts after a click;
  // Enter still activates the focused button. Other buttons stay native.
  if (button && !button.matches('.scene-card, .transition-button')) return;
  // A held Space must not arm a native button click on keyup after the first
  // shortcut was handled. Separate physical presses continue to swap normally.
  if (e.repeat) { if (e.code === 'Space') e.preventDefault(); return; }
  if (motion.elapsedMs.value !== null) {
    if (e.key === 'Escape') { e.preventDefault(); motion.stop(); }
    if (e.code === 'Space') { e.preventDefault(); if (motion.playing.value) motion.pause(); else if (motion.sceneId.value) motion.play(motion.sceneId.value, motion.layerId.value, motion.durationMs.value); }
    return;
  }
  if (e.code === 'Space' && canOperate.value && selected.value) { e.preventDefault(); take(e.shiftKey ? 'fade' : 'cut'); }
  if (e.key === 'Escape') {
    if (studio.croppingLayerId) studio.croppingLayerId = null;
    else studio.selectedLayerId = null;
  }
}
onMounted(() => window.addEventListener('keydown', keydown));
onBeforeUnmount(() => window.removeEventListener('keydown', keydown));
</script>

<template>
  <LoginGate v-if="identity.ready && (!identity.isAuthenticated || launchWaitsFor)" />
  <div v-else-if="identity.ready && !canOperate" class="studio-loading"><h1>Studio access</h1><p>Your account needs an author or owner role for all channels.</p><button class="s-button" @click="router.push('/')">Back to Present</button></div>
  <div v-else class="studio-app" :class="{ 'inspector-collapsed': inspectorCollapsed, 'scenes-collapsed': scenesCollapsed }" :style="{ '--studio-header-height': headerHeight + 'px', '--studio-footer-height': statusHeight + 'px' }" @keydown.capture="clipboardKeydown" @copy.capture="clipboardEvent" @paste.capture="clipboardEvent">
    <WorkspaceHeader ref="studioHeader">
      <RouterLink v-if="mediaReturn" :to="mediaReturn" class="s-button"><ArrowLeft :size="14" />Back to Media</RouterLink>
    </WorkspaceHeader>
    <template v-if="identity.ready && canOperate && studio.state">
    <SceneShortcutsDialog v-model:open="sceneShortcutsOpen" />
    <SceneTemplateDialog v-model:open="sceneTemplatesOpen" />
    <Dialog v-model:open="renameSceneOpen"><DialogContent class="studio-dialog sm:max-w-[400px]">
      <DialogHeader><DialogTitle>Rename scene</DialogTitle><DialogDescription>Give this scene a name you can find quickly.</DialogDescription></DialogHeader>
      <form class="scene-rename-form" @submit.prevent="saveSceneName">
        <label class="studio-field">Scene name<input v-model="sceneNameDraft" maxlength="100" required :disabled="sceneRenameSaving" @focus="($event.target as HTMLInputElement).select()" /></label>
        <div class="scene-rename-actions"><button type="button" class="s-button" :disabled="sceneRenameSaving" @click="renameSceneOpen = false">Cancel</button><button class="s-button primary" :disabled="!sceneNameDraft.trim() || sceneRenameSaving">{{ sceneRenameSaving ? 'Saving…' : 'Save name' }}</button></div>
      </form>
    </DialogContent></Dialog>

    <aside id="studio-scenes" v-show="!scenesCollapsed" class="scene-sidebar" aria-label="Scenes">
      <div class="sidebar-title"><span>Scenes <small class="panel-count">{{ studio.state.scenes.length }}</small></span><button class="s-icon" aria-label="Scene shortcuts" title="Scene shortcuts" @click="sceneShortcutsOpen = true"><Keyboard :size="15" /></button><button class="s-icon" aria-label="Add scene" title="Add scene from template or blank" @click="sceneTemplatesOpen = true"><Plus :size="16" /></button><button class="s-icon" aria-label="Collapse scenes" title="Collapse scenes" @click="collapseScenes"><PanelLeftClose :size="15" /></button></div>
      <div class="scene-browser-tools">
        <label data-field-group class="scene-search"><Search :size="13" /><input v-model="sceneSearch" aria-label="Find a scene" placeholder="Find a scene…" @keydown.esc.stop="sceneSearch = ''" /><button v-if="sceneSearch" class="s-icon" aria-label="Clear scene search" @click="sceneSearch = ''"><X :size="12" /></button></label>
        <div class="scene-view-controls" role="group" aria-label="Scene list appearance"><button class="s-icon" :aria-pressed="sceneView === 'thumbnails'" aria-label="Show scene thumbnails" title="Thumbnail view" @click="sceneView = 'thumbnails'"><LayoutGrid :size="13" /></button><button class="s-icon" :aria-pressed="sceneView === 'list'" aria-label="Show compact scene list" title="Compact list" @click="sceneView = 'list'"><List :size="14" /></button></div>
      </div>
      <p id="scene-reorder-help" class="sr-only">Drag a scene by its handle to arrange it. With a scene focused, press {{ keyName('alt') }} and the up or down arrow to move it. This does not change Preview or Program. Right-click a scene, or press Shift and F10, for scene actions.</p>
      <VueDraggable :model-value="filteredScenes" draggable=".scene-card" handle=".scene-drag-handle" :animation="140" :disabled="!canOperate || sceneOrderSaving" :delay="120" :delay-on-touch-only="true" :touch-start-threshold="5" :fallback-tolerance="5" :force-fallback="true" :fallback-on-body="true" :scroll="false" ghost-class="scene-sort-ghost" chosen-class="scene-sort-chosen" :class="['scene-list', { 'is-compact': sceneView === 'list' }]" aria-label="Scenes" aria-describedby="scene-reorder-help" @start="startSceneDrag" @end="endSceneDrag"><SceneContextMenu v-for="scene in filteredScenes" :key="scene.id" :name="scene.name" :disabled="!canOperate || sceneOrderSaving || !!draggingSceneId" :first="studio.state.scenes[0]?.id === scene.id" :last="studio.state.scenes[studio.state.scenes.length - 1]?.id === scene.id" @rename="renameScene(scene)" @duplicate="run(studio.addScene(true, scene.id))" @settings="showSceneSettings(scene.id)" @move="moveSceneToEdge(scene.id, $event)" @delete="deleteScene(scene)" :channels="() => sceneLinkOptions(studio.state, scene, content.channels)" @link="(channelId, link) => linkScene(scene, channelId, link)"><button :data-scene-id="scene.id" :class="['scene-card', { selected: selected?.id === scene.id }]" :aria-pressed="selected?.id === scene.id" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" @click="selectScene(scene.id)" @keydown="sceneOrderKey($event, scene.id)">
        <span v-if="canOperate" class="scene-drag-handle" :title="'Drag to arrange · ' + keyLabel('alt+up') + ' / ' + keyLabel('alt+down')" aria-hidden="true"><GripVertical :size="14" /></span>
        <div class="scene-thumbnail" title="Scene preview · camera and screen stills refresh periodically"><SceneThumbnail :scene="scene" :sources="studio.state.sources" /><span v-if="isLive(scene)" class="scene-live"><span />PROGRAM</span><SceneScreenTags v-if="pinnedScreens.get(scene.id)" :screens="pinnedScreens.get(scene.id)!" /><span class="scene-number">{{ sceneNumber(scene.id) }}</span></div>
        <div class="scene-meta"><div class="scene-label"><span>{{ scene.name }}</span><span v-if="selected?.id === scene.id" class="preview-dot" /></div><small>{{ scene.layers.length }} layers<span v-if="isLive(scene)" class="scene-inline-live">Program</span><SceneScreenTags v-if="pinnedScreens.get(scene.id)" inline :screens="pinnedScreens.get(scene.id)!" /><SceneProgramLinks v-if="programLinks.get(scene.id)" :links="programLinks.get(scene.id)!" /></small></div>
      </button></SceneContextMenu><div v-if="!filteredScenes.length" class="scene-search-empty"><EmptyStateIcon :subject="sceneSearch.trim() ? 'search' : 'studio'" /><b>{{ sceneSearch.trim() ? 'No matching scenes' : 'No scenes yet' }}</b><span>{{ sceneSearch.trim() ? 'Try a different name.' : 'Start with a scene for your service.' }}</span><button v-if="sceneSearch.trim()" class="s-button" @click="sceneSearch = ''">Clear search</button><button v-else class="s-button" @click="sceneTemplatesOpen = true"><Plus :size="12" />New scene</button></div></VueDraggable>
      <span class="sr-only" role="status">{{ sceneOrderMessage }}</span>
      <div class="scene-sidebar-footer"><button class="s-button" @click="sceneTemplatesOpen = true"><Plus :size="13" /> New scene</button><button class="s-icon" title="Duplicate scene" aria-label="Duplicate scene" :disabled="!selected" @click="run(studio.addScene(true))"><Copy :size="14" /></button><button class="s-icon" title="Delete scene" aria-label="Delete scene" :disabled="!selected" @click="deleteScene()"><Trash2 :size="14" /></button></div>
    </aside>

    <main class="studio-workspace">
      <h1 class="sr-only">Production Studio</h1>
      <p v-if="studio.loadError || studio.statusError" class="studio-local-status" role="status">{{ studio.loadError || studio.statusError }} <button class="s-button" @click="studio.load()">Retry connection</button></p>
      <div class="workspace-heading"><div class="workspace-context"><button ref="scenesToggle" class="s-icon panel-toggle scenes-toggle" :aria-label="scenesCollapsed ? 'Show scenes' : 'Hide scenes'" :title="scenesCollapsed ? 'Show scenes' : 'Hide scenes'" :aria-expanded="!scenesCollapsed" aria-controls="studio-scenes" @click="scenesCollapsed = !scenesCollapsed"><PanelLeftOpen v-if="scenesCollapsed" :size="17" /><PanelLeftClose v-else :size="17" /></button><Layers :size="15" class="workspace-scene-icon" /><span class="workspace-scene-label">Scene</span><ChevronRight :size="12" class="workspace-scene-label" /><b>{{ selected?.name ?? 'Select a scene' }}</b><span v-if="liveEdited" class="scene-edit-status">Unpublished changes</span></div><div class="workspace-heading-tools"><button v-if="fullscreenSupported" class="s-icon panel-toggle studio-fullscreen-toggle" :aria-label="isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'" :title="isFullscreen ? 'Exit fullscreen — F or Esc' : 'Enter fullscreen — F'" aria-keyshortcuts="F" :aria-pressed="isFullscreen" @click="toggleFullscreen"><Minimize2 v-if="isFullscreen" :size="16" /><Maximize2 v-else :size="16" /></button><button class="s-icon" aria-label="Studio guide" title="Studio guide" @click="guideOpen = true"><CircleHelp :size="17" /></button><button ref="inspectorToggle" class="s-icon inspector-toggle" :aria-label="inspectorCollapsed ? 'Show inspector' : 'Hide inspector'" :title="inspectorCollapsed ? 'Show inspector' : 'Hide inspector'" :aria-expanded="!inspectorCollapsed" aria-controls="studio-inspector" @click="inspectorCollapsed = !inspectorCollapsed"><PanelRightOpen v-if="inspectorCollapsed" :size="18" /><PanelRightClose v-else :size="18" /></button></div></div>
      <Notice v-if="engineError" class="engine-alert" tone="warning" title="Engine unavailable"><p class="engine-alert-text">{{ engineError }}</p><details class="engine-diagnostics" @toggle="showEngineDiagnostics"><summary>Technical details</summary><pre>{{ diagnosticsLoading ? 'Loading details…' : engineDiagnostics }}</pre></details><template #actions><button type="button" :disabled="studio.engineBusy || !!recording" @click="studio.toggleEngine"><RotateCcw :size="12" />{{ studio.engineBusy ? 'Starting…' : 'Retry' }}</button></template></Notice>
      <div v-if="studio.state.channelInsert" class="studio-banner" role="status">An earlier channel override is still on Program. Cut or Fade a Studio scene to return to scene-only control.</div>
      <div v-if="mediaOutputId" class="studio-banner" role="status">
        <span>{{ mediaOutputId === 'program' ? 'Program still holds this image. Take a different scene or clear Program before deleting the image from Media.' : 'This pinned output still holds the image. Change its route or refresh it from the edited scene before deleting the image from Media.' }}</span>
        <button v-if="mediaOutputId === 'program' && studio.state.program" class="s-button" @click="clearProgram">Clear Program</button>
        <button class="s-icon" aria-label="Dismiss media usage guidance" @click="mediaOutputId = null"><X :size="14" /></button>
      </div>
      <div v-if="!studio.state.scenes.length && studio.state.program" class="studio-banner studio-clear-program" role="status"><span>Program is still showing the last live scene.</span><button class="s-button" @click="clearProgram">Clear Program</button></div>
      <div class="monitors-grid">
        <StudioMonitorPanel label="Preview" class="preview-panel">
          <template #scene><span class="monitor-scene-name">{{ selected?.name ?? 'Choose a scene' }}</span><i v-if="liveEdited">Unpublished edits</i><ScenePinnedStatus v-if="selected && pinnedScreens.get(selected.id)" :screens="pinnedScreens.get(selected.id)!" :can-operate="canOperate" :pending="!!studio.saving" @update="updatePinned" /></template>
          <template #default="{ fullscreen }"><StudioCanvas :inert="fullscreen" :scene="selected" :sources="studio.state.sources" :engine-running="engineRunning" :monitor-suspended="broadcast.open" @inspect="inspectLayer" /></template>
          <template #footer><span>Draft · 1920 × 1080</span><button v-if="sceneAnimationDuration" class="scene-rehearsal-button" :aria-label="scenePreviewPlaying ? 'Pause scene animation preview' : 'Preview scene animations'" title="Rehearse all element animations locally" @click="previewSceneAnimations"><Pause v-if="scenePreviewPlaying" :size="11" /><Play v-else :size="11" />{{ scenePreviewPlaying ? 'Pause' : 'Rehearse' }}</button><span>16:9</span></template>
        </StudioMonitorPanel>
        <div class="transition-controls" role="group" aria-label="Scene transitions">
          <button class="transition-button" aria-label="Cut" aria-keyshortcuts="Space" title="Cut and swap Preview / Program — Space" :disabled="!canTake" @click="take('cut')"><span>Cut<ArrowRightLeft :size="14" /></span><kbd aria-hidden="true">Space</kbd></button>
          <button class="transition-button fade-button" :class="{ 'will-morph': willMorph }" :data-morph-ready="willMorph ? 'true' : undefined" aria-label="Fade" aria-keyshortcuts="Shift+Space" :title="fadeTitle" :disabled="!canTake" @click="take('fade')"><span>Fade<ArrowRightLeft :size="14" /><i v-if="willMorph" class="morph-ready-dot" aria-hidden="true" /></span><kbd aria-hidden="true">{{ keyLabel('shift+space') }}</kbd></button>
          <label class="transition-duration"><span>Duration</span><span data-field-group class="duration-field"><input v-model="fadeDurationInput" type="number" aria-label="Fade duration" min="100" max="3000" step="50" @change="setFadeDuration" /><span>ms</span></span></label>
        </div>
        <StudioMonitorPanel label="Program" class="program-panel">
          <template #scene>{{ studio.state.program?.name ?? 'Nothing on air yet' }}</template>
          <div class="monitor-frame"><LoadingSkeleton v-if="!programReady && studio.state.program && engineRunning" class="program-connecting-skeleton" label="Connecting to Program…"><Skeleton height="100%" :radius="0" /></LoadingSkeleton><div v-else-if="!programReady" class="program-empty"><EmptyStateIcon v-if="!studio.state.program" subject="output" /><Monitor v-else :size="28" :stroke-width="1.25" /><b>{{ studio.state.program ? engineRunning ? 'Connecting to Program…' : 'Engine offline' : 'No scene on Program' }}</b><p>{{ studio.state.program ? studio.state.program.name : 'Choose a scene, then Cut or Fade to Program.' }}</p></div><StudioMonitor v-if="!broadcast.open || monitorAudio" output-id="program" compact-program :audible="monitorAudio" @ready="programReady = $event" @audio-ready="programAudioReady = $event" @blocked="monitorAudio = false" /><span v-if="programReady" class="program-badge"><span />LIVE PROGRAM</span><span v-if="recording && programReady" class="recording-badge">● REC</span></div>
          <template #footer><span>Program · Main audio</span><button :class="{ active: monitorAudio }" @click="monitorAudio = !monitorAudio" :title="monitorAudio ? !programReady ? 'Waiting for Program to connect' : !programAudioReady ? 'Program is connected but audio has not arrived. Check the Main input.' : 'Mute monitoring' : 'Monitor audio — use headphones'"><Headphones :size="12" />{{ monitorLabel }}</button></template>
        </StudioMonitorPanel>
      </div>
      <p class="preview-note"><Lock :size="11" />Edits stay in Preview until you Cut or Fade.</p>

      <div class="production-tools">
        <section class="tool-panel source-panel" aria-label="Sources"><div class="tool-heading"><h2>Sources <span class="panel-count">{{ studio.state.sources.length }}</span></h2><button class="s-icon source-new-button" aria-label="Add production source" title="Create a reusable source" @click="addSourceDialog"><Plus :size="15" /><span>New source</span></button></div>
          <div class="source-list">
            <p v-if="studio.state.sources.length" class="source-list-hint">Reusable inputs for your scenes</p>
            <div v-if="!studio.state.sources.length" class="sources-empty"><EmptyStateIcon subject="media" /><b>No sources added</b><p>Connect a camera or microphone,<br />or add media and presentation channels.</p><button class="s-button" @click="addSourceDialog"><Plus :size="13" /> Add source</button></div>
            <div v-for="source in studio.state.sources" :key="source.id" class="source-row" :data-source-id="source.id">
              <span class="source-type-icon"><component :is="source.id === 'lumen_presentation_music' ? Music2 : icons[source.kind]" :size="15" /></span>
              <button type="button" class="source-name source-properties-trigger" :aria-label="'Open properties for ' + source.name" title="Source properties" @click="editSourceDialog(source)"><div class="source-name-line"><b :title="source.name">{{ source.name }}</b><span v-if="source.id === studio.state.mainAudioSourceId && mainAudioBadge" class="main-audio-badge source-main-audio-badge" data-testid="source-main-audio-badge" :data-state="mainAudioBadge.state" :title="mainAudioBadge.title" role="status"><VolumeX v-if="mainAudioBadge.state === 'muted'" :size="10" aria-hidden="true" /><AlertCircle v-else-if="['disconnected', 'error', 'no-audio'].includes(mainAudioBadge.state)" :size="10" aria-hidden="true" />{{ mainAudioBadge.label }}</span></div><small :class="{ 'danger-text': studio.status.sources[source.id] === 'error', 'source-health-label': !studio.status.sourceErrors[source.id] && !!studio.inputWarnings[source.id] }" :title="studio.status.sourceErrors[source.id] || studio.inputWarnings[source.id]?.message">{{ source.id === 'lumen_presentation_music' ? 'Controlled by the Studio music queue' : studio.status.sourceErrors[source.id] || studio.inputWarnings[source.id]?.label || (source.kind === 'slideshow' ? `${source.slideshow?.slides.length ?? 0} ${(source.slideshow?.slides.length ?? 0) === 1 ? 'slide' : 'slides'} · ${source.playback?.paused ? 'Paused' : studio.status.sources[source.id] === 'ready' ? 'Ready' : engineRunning ? studio.status.sources[source.id] || 'Loading' : 'Ready when engine starts'}` : source.playback?.paused ? 'Paused' : studio.status.sources[source.id] === 'ready' ? 'Ready' : studio.status.sources[source.id] === 'loading' && ['camera', 'screen'].includes(source.kind) ? 'Waiting for video signal' : ['camera', 'screen', 'microphone'].includes(source.kind) ? 'Input not connected' : engineRunning ? studio.status.sources[source.id] || 'Loading' : 'Ready when engine starts') }}</small></button>
              <template v-if="['video', 'audio'].includes(source.kind)">
                <button class="s-icon" :aria-label="(source.playback?.paused ? 'Play ' : 'Pause ') + source.name" :title="source.playback?.paused ? 'Play source' : 'Pause source'" @click="playback(source)"><Play v-if="source.playback?.paused" :size="13" /><Pause v-else :size="13" /></button>
                <button class="s-icon" :aria-label="'Restart ' + source.name" title="Restart source" @click="playback(source, true)"><RotateCcw :size="13" /></button>
                <button class="s-icon" :class="{ 'source-looping': source.loop }" :aria-label="'Loop ' + source.name" :aria-pressed="source.loop" title="Toggle loop" @click="run(studio.updateSource(source.id, { loop: !source.loop }))"><Repeat :size="13" /></button>
              </template>
              <template v-else-if="source.kind === 'slideshow'">
                <button class="s-icon" :aria-label="(source.playback?.paused ? 'Play ' : 'Pause ') + source.name" :title="source.playback?.paused ? 'Play slideshow' : 'Pause slideshow'" @click="playback(source)"><Play v-if="source.playback?.paused" :size="13" /><Pause v-else :size="13" /></button>
                <button class="s-icon" :disabled="(source.slideshow?.slides.length ?? 0) < 2" :aria-label="'Next slide for ' + source.name" title="Next slide" @click="run(studio.stepSlideshow(source.id, 1))"><SkipForward :size="13" /></button>
                <button class="s-icon" :class="{ 'source-looping': source.loop }" :aria-label="'Loop ' + source.name" :aria-pressed="source.loop" title="Toggle loop" @click="run(studio.updateSource(source.id, { loop: !source.loop }))"><Repeat :size="13" /></button>
              </template>
              <button v-if="!['microphone', 'audio'].includes(source.kind)" class="s-icon" :aria-label="'Add ' + source.name + ' to scene'" title="Place in selected scene" :disabled="!selected" @click="run(studio.addLayer({ kind: 'source', name: source.name, sourceId: source.id, x: 0, y: 0, width: 100, height: 100 }))"><Layers :size="13" /></button>
              <button v-if="source.id !== 'lumen_presentation_music' && ['camera', 'screen', 'microphone'].includes(source.kind)" class="source-connect" @click="studio.connectedSources.includes(source.id) ? studio.disconnectSource(source.id) : connect(source)">{{ studio.connectedSources.includes(source.id) ? 'Disconnect' : 'Connect' }}</button>
              <button class="s-icon" :aria-label="'Properties for ' + source.name" title="Source properties" @click="editSourceDialog(source)"><Settings2 :size="14" /></button>
              <button class="s-icon" title="Remove source" :aria-label="'Remove ' + source.name" @click="deleteSource(source)"><Trash2 :size="12" /></button>
              <div v-if="studio.inputWarnings[source.id]" class="audio-main-warning source-health-warning" data-testid="source-frame-rate-warning" role="status" :title="studio.inputWarnings[source.id].message"><AlertCircle :size="12" /><span>{{ studio.inputWarnings[source.id].hint }}</span><button v-if="studio.inputWarnings[source.id].action === 'microphone-settings' && canOpenPrivacySettings()" data-testid="source-microphone-settings" @click="openMicrophoneSettings()">{{ privacySettingsLabel(platform) }}</button><button @click="editSourceDialog(source)">Source settings</button></div>
            </div>
          </div>
        </section>
        <StudioLayersPanel @add-source="addSourceDialog" @inspect="inspectLayer" />
        <section class="tool-panel audio-panel" aria-label="Audio mixer"><div class="tool-heading"><h2><Volume2 :size="15" />Audio <span class="panel-count">{{ audioSources.length }}</span></h2></div>
          <div class="audio-list">
            <div class="studio-music-queue"><span>Music queue</span><MusicMiniPlayer /></div>
            <div v-if="audioSetupMessage" class="audio-setup-message" role="status"><AlertCircle :size="13" /><span>{{ audioSetupMessage }}</span><button v-if="mainAudio?.kind === 'camera' && (cameraAudioOff || ['disconnected', 'error'].includes(mainAudioBadge?.state ?? ''))" type="button" @click="editSourceDialog(mainAudio)">Camera settings</button></div>
            <div v-if="textOnlyMain && mainAudio" class="audio-main-warning legacy-main-warning" data-testid="main-audio-status" role="status"><AlertCircle :size="12" /><span><b>{{ mainAudio.name }}</b> is text-only. Choose an audio input as Main.</span><button class="s-icon" aria-label="Clear Main audio" title="Clear Main audio and mute this input" :disabled="!!studio.saving" @click="setMainAudio(null)"><X :size="12" /></button></div>
            <div v-if="!audioSources.length" class="panel-empty"><EmptyStateIcon subject="audio" /><span>Add a microphone, video, or audio file to start mixing.</span></div>
            <div v-for="source in audioSources" :key="source.id" class="audio-strip" :class="{ 'is-main-audio': source.id === studio.state.mainAudioSourceId }" data-testid="audio-mixer-source" :data-source-id="source.id">
              <div class="audio-strip-top"><b :title="source.name">{{ source.name }}</b><div class="main-audio-actions" data-testid="main-audio-actions"><template v-if="source.id === studio.state.mainAudioSourceId"><span class="main-audio-badge" data-testid="main-audio-badge" title="Main audio · persists across every scene">Main</span><button class="s-icon clear-main-audio" aria-label="Clear Main audio" title="Clear Main audio and mute this input" :disabled="!!studio.saving" @click="setMainAudio(null)"><X :size="11" /></button></template><button v-else class="set-main-audio" :aria-label="'Set ' + source.name + ' as Main audio'" title="Keep this audio input across every scene" :disabled="!!studio.saving" @click="setMainAudio(source.id)">Set as Main</button></div><span>{{ db(source.audio.volume) }} dB</span><button class="s-icon" :class="{ muted: source.audio.muted }" :aria-label="(source.audio.muted ? 'Unmute ' : 'Mute ') + source.name" :aria-pressed="source.audio.muted" :disabled="!!studio.saving" @click="updateAudio(source, { muted: !source.audio.muted })"><VolumeX v-if="source.audio.muted" :size="14" /><Volume2 v-else :size="14" /></button></div>
              <p v-if="microphoneOf(source)" class="audio-strip-microphone" data-testid="audio-microphone" :title="microphoneOf(source)"><Mic :size="11" aria-hidden="true" /><span>{{ microphoneOf(source) }}</span></p>
              <div v-if="mainAudioUnavailable(source)" class="audio-main-warning" data-testid="main-audio-status" role="status"><AlertCircle :size="12" /><span :title="studio.status.sourceErrors[source.id]">{{ studio.status.sourceErrors[source.id] || 'Main input disconnected. No automatic fallback.' }}</span><button @click="editSourceDialog(source)">Source settings</button></div>
              <SegmentedMeter :label="source.name + ' input level'" :percent="audioMeterPercent(studio.status.levels[source.id])" />
              <StudioPropertyInput type="range" :identity="source.id + ':volume'" min="0" max="1" step="0.01" :aria-label="source.name + ' volume'" :value="source.audio.volume" :pending="!!studio.saving" @commit="updateAudio(source, { volume: Number($event) }, source.id + ':volume')" />
              <div class="audio-routing"><span v-if="source.id === studio.state.mainAudioSourceId" class="main-audio-routing">Every scene</span><select v-else :aria-label="source.name + ' audio mode'" :value="source.audio.mode" :disabled="!!studio.saving" @change="updateAudio(source, { mode: value($event) as 'always' | 'follow' })"><option value="always">Always on</option><option value="follow">Follow scene</option></select><label>Delay <StudioPropertyInput type="number" :identity="source.id + ':delay'" min="0" max="2000" step="10" integer :value="source.audio.delayMs" :aria-label="source.name + ' delay'" :pending="!!studio.saving" :disabled="!!studio.saving" @commit="updateAudio(source, { delayMs: Number($event) })" /> ms</label></div>
            </div>
          </div>
          <OutputAudioControl />
        </section>
      </div>
      <OutputsSummary :outputs="studio.state.outputs" :engine-running="engineRunning" :program-selected="!!studio.state.program" />
    </main>

    <StudioInspector v-show="!inspectorCollapsed" @collapse="collapseInspector" @edit-source="editSourceDialog" />
    <ProductionStatusBar ref="statusBar" />
    <SourceDialog v-model:open="sourceOpen" :source-id="propertiesSourceId" />
    <Dialog v-model:open="guideOpen"><DialogContent class="studio-dialog sm:max-w-[520px]"><DialogHeader><DialogTitle>Your production, in focus.</DialogTitle><DialogDescription>A quick guide to the Studio workflow.</DialogDescription></DialogHeader><ol class="studio-guide"><li><b>Build your scenes.</b><span>Add sources and arrange layers in Preview. Select a layer to edit it; drag to move and use its corner to resize. Undo a scene edit with {{ keyLabel('mod+z') }} and redo with {{ keyLabel('mod+shift+z') }}; undo never changes Program.</span></li><li><b>Start the engine.</b><span>The station runs a dedicated renderer. File playback, outputs, and recording continue when you change workspaces or close the control page.</span></li><li><b>Take the moment live.</b><span>Cut instantly with Space, or Fade with {{ keyLabel('shift+space') }}. Preview goes live and the previous Program scene returns to Preview, ready to switch back. Set the fade duration between the monitors. Shortcuts pause while you type or use a dialog. Draft edits stay separate from Program and pinned output snapshots.</span></li><li><b>Choose each screen’s picture.</b><span>Follow Program, or pin a scene. Reapply a pinned scene with its refresh button. Blanking only hides that output’s picture; audio has its own control.</span></li><li><b>Keep a record.</b><span>Record captures Program plus master audio. Browser cameras and screen shares require their publishing tab to remain open. Use headphones for monitoring.</span></li></ol></DialogContent></Dialog>
    </template>
    <template v-else>
      <aside v-show="!scenesCollapsed" class="scene-sidebar" aria-label="Scenes"><div class="sidebar-title"><span>Scenes</span></div><p class="studio-local-status" role="status">{{studio.loadError ? 'Scenes are unavailable until the station reconnects.' : 'Loading saved scenes…'}}</p></aside>
      <main class="studio-workspace" :aria-busy="!studio.loadError">
        <h1 class="studio-opening-title">Production Studio</h1>
        <p class="studio-local-status" :role="studio.loadError ? 'alert' : 'status'">{{studio.loadError || (!identity.ready ? 'Opening your local session…' : 'Loading Studio from this station…')}} <button v-if="studio.loadError" class="s-button" @click="studio.load()">Retry Studio</button></p>
        <div class="monitors-grid studio-opening-monitors">
          <StudioMonitorPanel label="Preview" class="preview-panel"><div class="studio-opening-monitor"><Monitor :size="26"/><span>Loading saved preview…</span></div></StudioMonitorPanel>
          <div class="transition-controls" role="group" aria-label="Scene transitions"><button class="transition-button" disabled title="Waiting for saved scenes"><span>Cut<ArrowRightLeft :size="14" /></span><kbd aria-hidden="true">Space</kbd></button><button class="transition-button fade-button" disabled title="Waiting for saved scenes"><span>Fade<ArrowRightLeft :size="14" /></span><kbd aria-hidden="true">{{ keyLabel('shift+space') }}</kbd></button></div>
          <StudioMonitorPanel label="Program" class="program-panel"><div class="studio-opening-monitor"><Monitor :size="26"/><span>Checking station output…</span></div></StudioMonitorPanel>
        </div>
        <div class="production-tools"><section class="tool-panel" aria-label="Sources"><div class="tool-heading"><h2>Sources</h2></div><p class="studio-local-status">Saved inputs will appear here.</p></section><section class="tool-panel" aria-label="Audio mixer"><div class="tool-heading"><h2>Audio</h2></div><p class="studio-local-status">Loading saved audio configuration…</p></section></div>
      </main>
      <aside v-show="!inspectorCollapsed" class="studio-inspector studio-opening-design" aria-label="Design inspector"><h2>Design</h2><p>Select a layer once your scenes are ready.</p></aside>
    </template>
  </div>
</template>

<style scoped>
.studio-local-status{padding:12px 16px;color:var(--text-muted);font-size:12px;line-height:1.6}.studio-local-status button{margin-left:8px}.studio-opening-title{font-size:16px;font-weight:500}.studio-opening-monitors{margin-block:16px}.studio-opening-monitor{aspect-ratio:16/9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#090b0c;color:var(--text-muted);font-size:12px}.studio-opening-design{padding:20px;color:var(--text-muted);font-size:12px;line-height:1.7}.studio-opening-design h2{font-size:14px;color:var(--text-primary);margin-bottom:12px}

.studio-music-queue {padding:10px 8px; border-bottom:1px solid var(--border-hair); min-width:0}.studio-music-queue>span {display:block;font-size:10px;color:var(--text-muted);margin-bottom:6px}.studio-music-queue :deep(.music-mini-player) {width:100%;min-width:0;flex-wrap:wrap}.studio-music-queue :deep(.music-mini-player>*) {min-width:0}
</style>
