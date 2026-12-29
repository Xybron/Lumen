import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { toast } from 'vue-sonner';
import { studioApi, studioRequest } from '@/lib/studio/api';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import { StudioPeer, StudioSignal } from '@/lib/studio/signal';
import { shortId } from '@/lib/ids';
import { reorderScenes } from '@/lib/studio/scene-order';
import { animationFromPreset, cloneAnimation } from '@/lib/studio/animation';
import { textPaddingForLayer, type TextPaddingInsets } from '@/lib/studio/text-padding';
import { avoidedCameraFormat, openDeviceCapture, type InputSelection } from '@/lib/studio/device-capture';
import { soundName } from '@/lib/studio/input-sound';
import { InputHealthMonitor, type InputHealthSample, type InputHealthWarning } from '@/lib/studio/input-health';
import { canOpenPrivacySettings, microphoneAccess, openMicrophoneSettings, privacySettingsLabel } from '@/lib/studio/media-access';
import { inputVideoPolicy } from '@/lib/studio/output-encoding';
import { arrangeLayers, layerAlignment, layerPreset, nudgeLayerGeometry, reorderLayers, type LayerAlignment, type LayerArrangeAction, type LayerPreset } from '@/lib/studio/layer-layout';
import { notesLayerPreset } from '@/lib/studio/notes-layout';
import { frameAspectPresetPatch, patchLayerCrop, patchMediaFrame, type FrameAspectPreset } from '@/lib/studio/layer-crop';
import { buildSceneFromTemplate, type SceneTemplate, type SlotBindings } from '@/lib/studio/scene-templates';
import { applySceneHistory, SceneHistory, sceneHistoryStep, type SceneHistoryDirection, type SceneHistoryResult } from '@/lib/studio/scene-history';
import type { Channel } from '@/types';
import type { ChannelProgramRequest, ProductionState, StudioStatus, StudioRecording, StudioScene, SceneLayer, StudioSource, StudioCommand, LayerAnimation, LayerCrop, LayerMediaFrame, LayerTracking, SlideshowConfig, ScriptureLayerDesign, ScriptureElement, ScriptureTextStyle, LyricsLayerDesign, LyricsElement, LayerElementTextStyle } from '../../../shared/production';

export function newLayer(patch: Partial<SceneLayer> = {}): SceneLayer {
  return { id: shortId('layer'), name: 'Text', kind: 'text', visible: true, locked: false,
    x: 10, y: 40, width: 80, height: 20, opacity: 1, fit: 'cover', text: 'Your words here',
    color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 500, align: 'center', radius: 0, ...patch };
}

export const useStudioStore = defineStore('studio', () => {
  const state = shallowRef<ProductionState | null>(null);
  const status = ref<StudioStatus>({ state: 'offline', fps: 0, levels: {}, sources: {}, sourceErrors: {}, recording: null });
  const recordings = ref<StudioRecording[]>([]);
  const loadError = ref(''), statusError = ref(''), statusLoaded = ref(false);
  const loading = ref(true), saving = ref(0), engineBusy = ref(false), recordingBusy = ref(false);
  const selectedLayerId = ref<string | null>(null);
  const croppingLayerId = ref<string | null>(null);
  const connectedSources = ref<string[]>([]);
  const captures = new Map<string, { stream: MediaStream; peer: StudioPeer | null; preferredCodecFailed?: boolean }>();
  const signal = new StudioSignal();
  // The real microphone behind each connected camera and microphone. An input
  // that another Studio window sends is the one Program hears, so it comes last.
  const ownMicrophones = shallowRef<Record<string, string>>({}), otherMicrophones = shallowRef<Record<string, string>>({});
  const microphones = computed<Record<string, string>>(() => ({ ...ownMicrophones.value, ...otherMicrophones.value }));
  // Frame-rate and sound health of the inputs this window captures (see input-health.ts).
  const inputHealth = shallowRef<Record<string, InputHealthSample>>({});
  const inputWarnings = shallowRef<Record<string, InputHealthWarning>>({});
  const inputMonitor = new InputHealthMonitor({
    inputs: () => [...captures].map(([id, capture]) => ({ id, stream: capture.stream, peer: capture.peer,
      avoided: avoidedCameraFormat(capture.stream.getVideoTracks()[0]) })),
    cameraName: id => { const source = state.value?.sources.find(item => item.id === id); return source?.kind === 'camera' ? source.name : undefined; },
    // Presentation music is silent whenever it is paused; screens may share no sound.
    soundName: id => {
      const source = state.value?.sources.find(item => item.id === id);
      return source && id !== presentationMusicId && ['camera', 'microphone'].includes(source.kind) ? source.name : undefined;
    },
    microphoneAccess,
    onUpdate: (samples, warnings) => {
      inputHealth.value = samples;
      // The source list re-renders only when a warning actually changes.
      if (JSON.stringify(warnings) !== JSON.stringify(inputWarnings.value)) inputWarnings.value = warnings;
    },
    onNewWarning: (id, warning) => toast.warning(warning.label, { id: `input-health-${id}`, description: warning.message, duration: 20_000,
      ...(warning.action === 'microphone-settings' && canOpenPrivacySettings()
        ? { action: { label: privacySettingsLabel(navigator.platform), onClick: () => { void openMicrophoneSettings(); } } } : {}) }),
  });
  const identity = useIdentityStore();
  // Socket permissions are captured at connection time. Refresh them when the
  // operator or their access changes, never merely because a workspace mounts.
  watch([() => identity.ready ? identity.me?.id ?? null : null,
    () => identity.ready && identity.can('*', 'author')], () => signal.reconnect(), { flush: 'sync' });
  const selectedScene = computed(() => state.value?.scenes.find(s => s.id === state.value?.previewSceneId) ?? null);
  const selectedLayer = computed(() => selectedScene.value?.layers.find(l => l.id === selectedLayerId.value) ?? null);
  // A session-only layer clipboard. Each Copy owns a separate entry so a
  // later Copy cannot replace the contents of a Paste already in the queue.
  type LayerClipboardEntry = { layer: SceneLayer | null; pending: boolean; error?: string };
  const layerClipboard = shallowRef<LayerClipboardEntry | null>(null);
  const canPasteLayer = computed(() => !!layerClipboard.value && (layerClipboard.value.pending || !!layerClipboard.value.layer));
  const copiedLayerName = computed(() => layerClipboard.value?.layer?.name ?? '');
  // A scene selection can be waiting behind a save. Paste follows the scene
  // the operator just chose, without changing Preview before its queued edit.
  let pendingPreviewSelection: { id: string } | null = null;
  // Preview can change through a server-side bus swap or another operator,
  // not just selectScene(). Never leave the outgoing scene's layer selected.
  watch(() => state.value?.previewSceneId, () => { selectedLayerId.value = null; croppingLayerId.value = null; });
  watch(selectedLayerId, id => { if (croppingLayerId.value && croppingLayerId.value !== id) croppingLayerId.value = null; });
  const animationPresets = computed(() => [...(state.value?.animationPresets ?? [])].sort((a, b) => a.name.localeCompare(b.name)));
  let writes: Promise<unknown> = Promise.resolve();
  const pendingEdits = new Map<string, { mutator: (draft: ProductionState) => void; at: number; promise: Promise<void> }>();
  // Undo belongs to this tab's own scene edits (see scene-history.ts).
  const history = new SceneHistory();
  // Keep the last acknowledged document separate from a local Preview edit.
  // The WebSocket often acknowledges a save before its HTTP response arrives;
  // an older response must not roll the editor back to a previous revision.
  let confirmedState: ProductionState | null = null;
  function acceptState(document: ProductionState) {
    loadError.value = '';
    if (confirmedState && document.revision <= confirmedState.revision) return;
    confirmedState = document;
    state.value = document;
  }

  let statusVersion = 0;
  function acceptStatus(engine: StudioStatus) {
    statusVersion++;
    status.value = engine;
    statusLoaded.value = true;
    statusError.value = '';
  }
  signal.subscribe(m => {
    if (!identity.ready || !identity.isAuthenticated) return;
    if (m.state) acceptState(m.state);
    if (m.status) {
      const old = status.value.recording;
      acceptStatus(m.status);
      if (old?.id !== m.status.recording?.id || old?.status !== m.status.recording?.status) void refreshRecordings();
    }
    if (m.t === 'microphones') otherMicrophones.value = m.microphones ?? {};
    if (m.t === 'error' && m.error) toast.error(m.error);
    if (m.t === 'publish-ready' && m.sourceId && m.peerId && m.key) {
      const sourceId = m.sourceId, capture = captures.get(sourceId);
      if (capture) {
        capture.peer?.close();
        const peer = new StudioPeer(signal, m.peerId, m.key);
        capture.peer = peer;
        const video = capture.stream.getVideoTracks().find(track => track.readyState === 'live');
        const camera = state.value?.sources.find(source => source.id === sourceId)?.kind === 'camera';
        // Keep motion ahead of sharpness (clones made elsewhere may not carry the hint).
        if (video && camera && !video.contentHint) { try { video.contentHint = 'motion'; } catch { /* Optional hint. */ } }
        const policy = video && camera ? inputVideoPolicy(video.getSettings(), navigator.platform, capture.preferredCodecFailed) : null;
        peer.onPreferredVideoStartupFailed = () => {
          if (captures.get(sourceId) !== capture || capture.peer !== peer) return;
          // The preferred (GPU) encoder produced no pictures: publish again on the default codec.
          capture.preferredCodecFailed = true;
          signal.send({ t: 'publish', sourceId });
        };
        void peer.offer(capture.stream, policy?.encoding ?? { maxFramerate: 30 }, policy?.codec, policy?.degradationPreference)
          .catch(e => toast.error(`Input connection failed: ${e.message}`));
      }
    }
    if (m.t === 'signal' && m.key?.startsWith('in:')) void captures.get(m.key.slice(3))?.peer?.receive(m).catch(() => {});
  });
  signal.onConnected = () => { for (const sourceId of captures.keys()) { signal.send({ t: 'publish', sourceId }); shareMicrophone(sourceId); } };
  signal.onDisconnected = () => { otherMicrophones.value = {}; for (const capture of captures.values()) { capture.peer?.close(); capture.peer = null; } };

  let readGeneration = 0, readAt = 0;
  let stateRead: Promise<void> | undefined, statusRead: Promise<void> | undefined, recordingsRead: Promise<void> | undefined;
  function refreshStatus() {
    if (statusRead) return statusRead;
    const generation = readGeneration, version = statusVersion;
    const request = studioRequest<StudioStatus>('/status', { signal: AbortSignal.timeout(8000) })
      .then(engine => { if (generation === readGeneration && version === statusVersion) acceptStatus(engine); })
      .catch(error => {
        if (generation === readGeneration && version === statusVersion) statusError.value = error instanceof Error ? error.message : 'Could not check the engine.';
      })
      .finally(() => { if (statusRead === request) statusRead = undefined; });
    statusRead = request;
    return request;
  }
  // Saved scenes can render independently of engine telemetry and recordings.
  // Explicit load remains a real read for mutation/conflict recovery.
  function load(): Promise<void> {
    if (stateRead) return stateRead;
    const generation = readGeneration;
    loading.value = !state.value;
    loadError.value = '';
    void refreshStatus();
    const request = studioRequest<ProductionState>('', { signal: AbortSignal.timeout(8000) })
      .then(document => { if (generation === readGeneration) { acceptState(document); readAt = Date.now(); } })
      .catch(error => { if (generation === readGeneration) loadError.value = error instanceof Error ? error.message : 'Could not load Studio from this station.'; })
      .finally(() => { if (stateRead === request) { stateRead = undefined; loading.value = false; } });
    stateRead = request;
    return request;
  }
  function ensureLoaded(): Promise<void> {
    if (!state.value) return load();
    if (Date.now() - readAt > 15000) void load();
    return Promise.resolve();
  }
  watch(() => identity.me?.id, (id, previous) => {
    if (id === previous) return;
    readGeneration++;
    stateRead = statusRead = recordingsRead = undefined;
    readAt = 0;
    state.value = confirmedState = null;
    recordings.value = [];
    selectedLayerId.value = null;
    croppingLayerId.value = null;
    layerClipboard.value = null;
    pendingPreviewSelection = null;
    pendingEdits.clear();
    history.clear();
    loadError.value = statusError.value = '';
    statusLoaded.value = loading.value = false;
    status.value = { state: 'offline', fps: 0, levels: {}, sources: {}, sourceErrors: {}, recording: null };
  }, { flush: 'sync' });
  function enqueue(operation: (isCurrent: () => boolean) => Promise<void>) {
    const generation = readGeneration;
    const isCurrent = () => generation === readGeneration;
    saving.value++;
    const run = writes.then(() => { if (isCurrent()) return operation(isCurrent); }).catch(async error => {
      if (!isCurrent()) return;
      // Discard only the failed optimistic edit, not the mounted workspace.
      // Focused property inputs retain their own in-progress draft.
      state.value = confirmedState;
      toast.error(error.message);
      // A navigation read that began before this failure cannot recover it.
      await stateRead;
      if (isCurrent()) await load();
      throw error;
    })
      .finally(() => saving.value--);
    writes = run.catch(() => {});
    return run;
  }
  /** historyKey groups a burst of saves from one control into one undo step;
   * it defaults to the live control's key. */
  function edit(mutator: (draft: ProductionState) => void, liveKey?: string, historyKey = liveKey): Promise<void> {
    const pending = liveKey ? pendingEdits.get(liveKey) : undefined;
    if (pending) {
      pending.mutator = mutator;
      pending.at = Date.now();
      return pending.promise;
    }
    // Only consecutive edits to the same live control can be coalesced. A
    // different property or a command is an ordering boundary, never crossed.
    pendingEdits.clear();
    const entry = { mutator, at: Date.now(), promise: Promise.resolve() };
    entry.promise = enqueue(async isCurrent => {
      if (liveKey && pendingEdits.get(liveKey) === entry) pendingEdits.delete(liveKey);
      if (!state.value) return;
      const before = state.value, next = structuredClone(before); entry.mutator(next);
      const step = sceneHistoryStep(before, next);
      // Make the draft visible immediately while serializing writes. The
      // server still owns Program snapshots, routing and persistent Main audio.
      state.value = next;
      const saved = await studioApi.save(next);
      if (!isCurrent()) return;
      acceptState(saved);
      if (step) history.record(step, historyKey, entry.at);
    });
    if (liveKey) pendingEdits.set(liveKey, entry);
    return entry.promise;
  }
  /** Undo or redo this tab's last scene edit. It saves like any other edit,
   * against the current document: Program changes only at the next Take. */
  function stepHistory(direction: SceneHistoryDirection) {
    pendingEdits.clear();
    return enqueue(async isCurrent => {
      if (!state.value) return;
      const step = history.peek(direction);
      if (!step) { toast(direction === 'undo' ? 'Nothing to undo' : 'Nothing to redo', { id: 'studio-history', duration: 1600 }); return; }
      const next = structuredClone(state.value), result = applySceneHistory(next, step);
      if (!result.changed) {
        history.settle(direction, step, null);
        toast(`Can’t ${direction}: ${step.label}`, { id: 'studio-history', description: 'It was changed, locked or removed since.' });
        return;
      }
      state.value = next;
      const saved = await studioApi.save(next);
      if (!isCurrent()) return;
      acceptState(saved);
      history.settle(direction, step, result.inverse);
      revealHistory(direction, step.label, result);
    });
  }
  function revealHistory(direction: SceneHistoryDirection, label: string, result: SceneHistoryResult) {
    const preview = selectedScene.value;
    const layerId = result.layerIds.find(id => preview?.layers.some(layer => layer.id === id));
    if (layerId) selectedLayerId.value = layerId;
    else if (!preview?.layers.some(layer => layer.id === selectedLayerId.value)) selectedLayerId.value = null;
    // Undo never moves Preview to another scene; say where the change was made.
    if (result.sceneList || !result.sceneIds.length || result.sceneIds.includes(preview?.id ?? '')) return;
    const scene = state.value?.scenes.find(item => item.id === result.sceneIds[0]);
    toast(`${direction === 'undo' ? 'Undone' : 'Redone'} in ${scene ? `“${scene.name}”` : 'another scene'}`, { id: 'studio-history', description: label });
  }
  function command(command: StudioCommand) {
    pendingEdits.clear();
    return enqueue(async isCurrent => {
      if (!state.value) return;
      const saved = await studioApi.command(state.value.revision, command);
      if (isCurrent()) acceptState(saved);
    });
  }
  /** A channel page's Send to Program. The request is built from the latest
   * document when its turn in the queue comes, so a template fallback never
   * reuses a stale source list. */
  function takeChannel(channelId: string, request: (state: ProductionState) => Omit<ChannelProgramRequest, 'revision'>) {
    pendingEdits.clear();
    return enqueue(async isCurrent => {
      if (!state.value) return;
      const saved = await studioApi.takeChannel(channelId, { ...request(state.value), revision: state.value.revision });
      if (isCurrent()) acceptState(saved);
    });
  }
  function linkChannelScene(channelId: string, sceneId: string | null) { return command({ type: 'link-channel-scene', channelId, sceneId }); }
  function setMainAudio(sourceId: string | null) { return command({ type: 'set-main-audio', sourceId }); }
  function setMorphOnFade(morphOnFade: boolean) { return command({ type: 'set-transition-settings', morphOnFade }); }
  function saveAnimationPreset(name: string, animation: LayerAnimation) {
    return command({ type: 'save-animation-preset', name: name.trim(), animation: cloneAnimation(animation) });
  }
  function renameAnimationPreset(presetId: string, name: string) { return command({ type: 'rename-animation-preset', presetId, name: name.trim() }); }
  function deleteAnimationPreset(presetId: string) { return command({ type: 'delete-animation-preset', presetId }); }
  function applyAnimationPreset(presetId: string, layerId: string, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const preset = draft.animationPresets?.find(item => item.id === presetId);
      if (!preset) throw new Error('This animation preset is no longer in the library. Choose another preset.');
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === layerId);
      if (!layer) throw new Error('The selected layer is no longer available.');
      if (layer.locked) throw new Error('Unlock this layer before applying an animation preset.');
      layer.animation = animationFromPreset(preset);
    });
  }
  async function selectScene(id: string) {
    const selection = { id };
    pendingPreviewSelection = selection;
    selectedLayerId.value = null;
    try { await edit(d => { d.previewSceneId = id; }); }
    finally { if (pendingPreviewSelection === selection) pendingPreviewSelection = null; }
  }
  function reorderScene(id: string, targetId: string, placement: 'before' | 'after') {
    return edit(draft => { draft.scenes = reorderScenes(draft.scenes, id, targetId, placement); });
  }
  async function addScene(duplicate = false, sourceSceneId = selectedScene.value?.id) {
    const id = shortId('scene'), selected = state.value?.scenes.find(scene => scene.id === sourceSceneId);
    if (duplicate && !selected) return;
    const scene: StudioScene = duplicate && selected ? { ...structuredClone(selected), id, name: `${selected.name.slice(0, 95)} copy`, layers: selected.layers.map(l => ({ ...l, id: shortId('layer') })) } :
      { id, name: 'Untitled scene', background: '#141b21', layers: [] };
    const selection = { id };
    pendingPreviewSelection = selection;
    try {
      await edit(d => {
        const sourceIndex = duplicate ? d.scenes.findIndex(item => item.id === sourceSceneId) : -1;
        d.scenes.splice(sourceIndex < 0 ? d.scenes.length : sourceIndex + 1, 0, scene);
        d.previewSceneId = id;
      });
      selectedLayerId.value = null;
    } finally { if (pendingPreviewSelection === selection) pendingPreviewSelection = null; }
  }
  async function addSceneFromTemplate(
    template: SceneTemplate,
    bindings: SlotBindings,
    customName?: string,
    channels: readonly Channel[] = useContentStore().channels,
  ) {
    const existingSources = state.value?.sources ?? [];
    const built = buildSceneFromTemplate(template, bindings, existingSources, channels, customName);
    const selection = { id: built.scene.id };
    pendingPreviewSelection = selection;
    try {
      await edit(draft => {
        if (draft.scenes.length >= 60) throw new Error('This station already has 60 scenes. Delete a scene before adding another.');
        const rebuilt = buildSceneFromTemplate(template, bindings, draft.sources, channels, customName);
        rebuilt.scene.id = built.scene.id;
        if (draft.sources.length + rebuilt.newSources.length > 40) {
          throw new Error('The source library is full (40 sources). Remove an unused source or choose an existing source.');
        }
        for (const source of rebuilt.newSources) draft.sources.push(source);
        draft.scenes.push(rebuilt.scene);
        draft.previewSceneId = rebuilt.scene.id;
      });
      selectedLayerId.value = null;
      croppingLayerId.value = null;
    } finally { if (pendingPreviewSelection === selection) pendingPreviewSelection = null; }
  }
  async function removeScene(id: string) {
    await edit(d => { d.scenes = d.scenes.filter(s => s.id !== id); if (d.previewSceneId === id) d.previewSceneId = d.scenes[0]?.id ?? null; });
  }
  function updateScene(patch: Partial<StudioScene>, id = selectedScene.value?.id) {
    return edit(d => { const scene = d.scenes.find(s => s.id === id); if (scene) Object.assign(scene, patch); },
      Object.keys(patch).every(key => key === 'background' || key === 'backgroundGradient') && patch.background !== undefined ? `scene:${id}:background` : undefined);
  }
  async function addLayer(patch: Partial<SceneLayer>) {
    const sceneId = selectedScene.value?.id;
    if (!sceneId) return;
    const source = state.value?.sources.find(item => item.id === patch.sourceId);
    const notes = source?.kind === 'channel' && useContentStore().channels.find(channel => channel.id === source.channelId)?.kind === 'notes';
    const layer = newLayer({ ...(notes ? { channelStyle: 'slide' as const, fontSize: 54, background: '#11151be6', align: 'left' as const } : {}), ...patch });
    await edit(d => { d.scenes.find(s => s.id === sceneId)?.layers.push(layer); });
    if (state.value?.previewSceneId === sceneId) selectedLayerId.value = layer.id;
  }
  function updateLayer(id: string, patch: Partial<SceneLayer>, sceneId = selectedScene.value?.id) {
    return edit(d => {
      const layer = d.scenes.find(s => s.id === sceneId)?.layers.find(l => l.id === id);
      if (!layer) return;
      // Locking protects the content and geometry, including queued operations.
      // Names, visibility and the lock itself remain editable from the layer list.
      if (layer.locked) {
        for (const key of ['name', 'visible', 'locked'] as const) {
          if (patch[key] !== undefined) Object.assign(layer, { [key]: patch[key] });
        }
      } else {
        const { id: _id, ...changes } = patch;
        Object.assign(layer, changes);
      }
    }, Object.keys(patch).length === 1 && ['color', 'background', 'opacity', 'fillOpacity'].some(key => key in patch)
      ? `layer:${sceneId}:${id}:${Object.keys(patch)[0]}` : undefined);
  }
  function updateLayerScripture(id: string, patch: ScriptureLayerDesign, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      layer.scripture = { ...layer.scripture, ...patch };
    });
  }
  function updateScriptureElement(id: string, element: ScriptureElement, patch: ScriptureTextStyle, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      layer.scripture ??= {};
      layer.scripture[element] = { ...layer.scripture[element], ...patch };
    }, Object.keys(patch).length === 1 ? `layer:${sceneId}:${id}:scripture:${element}:${Object.keys(patch)[0]}` : undefined);
  }
  function updateLayerLyrics(id: string, patch: LyricsLayerDesign, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      layer.lyrics = { ...layer.lyrics, ...patch };
    });
  }
  function updateLyricsElement(id: string, element: LyricsElement, patch: LayerElementTextStyle, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      layer.lyrics ??= {};
      layer.lyrics[element] = { ...layer.lyrics[element], ...patch };
    }, Object.keys(patch).length === 1 ? `layer:${sceneId}:${id}:lyrics:${element}:${Object.keys(patch)[0]}` : undefined);
  }
  function updateLayerMediaBackground(id: string, patch: Partial<NonNullable<SceneLayer['mediaBackground']>>, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked || !layer.mediaBackground) return;
      // Merge at execution time so a quick dim/fit/loop adjustment cannot
      // overwrite another control with an earlier snapshot of the background.
      Object.assign(layer.mediaBackground, patch);
    }, Object.keys(patch).length === 1 ? `layer:${sceneId}:${id}:mediaBackground:${Object.keys(patch)[0]}` : undefined);
  }
  function updateLayerTextEffect<K extends 'textStroke' | 'textShadow'>(id: string, key: K, patch: Partial<NonNullable<SceneLayer[K]>>, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked || !layer[key]) return;
      Object.assign(layer[key]!, patch);
    }, Object.keys(patch).length === 1 ? `layer:${sceneId}:${id}:${key}:${Object.keys(patch)[0]}` : undefined);
  }
  function updateLayerTextPadding(id: string, change: { linked: boolean; side?: keyof TextPaddingInsets; value?: number } | null, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      if (!change) { delete layer.textPadding; return; }
      // Read the latest insets when this edit executes. Rapid edits to separate
      // sides must not replace each other with an earlier station snapshot.
      const insets = textPaddingForLayer(layer);
      const next = { ...(layer.textPadding ?? insets), linked: change.linked };
      if (change.side && change.value !== undefined && Number.isFinite(change.value)) {
        const width = layer.width * 19.2, height = layer.height * 10.8;
        const opposite = { top: 'bottom', right: 'left', bottom: 'top', left: 'right' } as const;
        const extent = change.side === 'left' || change.side === 'right' ? width : height;
        const max = change.linked ? (Math.min(width, height) - 1) / 2 : extent - insets[opposite[change.side]] - 1;
        const value = Math.max(0, Math.min(3840, max, change.value));
        if (change.linked) for (const side of ['top', 'right', 'bottom', 'left'] as const) next[side] = value;
        else {
          next[change.side] = value;
          next[opposite[change.side]] = insets[opposite[change.side]];
        }
      }
      // A link-only change preserves the saved sides, including values that
      // temporarily exceed a resized frame and are clamped only for rendering.
      layer.textPadding = next;
    });
  }
  function updateLayerCrop(id: string, patch: Partial<LayerCrop> | null, sceneId = selectedScene.value?.id) {
    const keys = patch ? Object.keys(patch) : [];
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      if (!patch) { delete layer.crop; return; }
      const next = patchLayerCrop(layer.crop, patch);
      if (next) layer.crop = next;
      else delete layer.crop;
    }, keys.length === 1 ? `layer:${sceneId}:${id}:crop:${keys[0]}` : undefined);
  }
  function updateLayerMediaFrame(id: string, patch: Partial<LayerMediaFrame> | null, sceneId = selectedScene.value?.id) {
    const keys = patch ? Object.keys(patch) : [];
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      if (!patch) { delete layer.mediaFrame; return; }
      const next = patchMediaFrame(layer.mediaFrame, patch);
      if (next) layer.mediaFrame = next;
      else delete layer.mediaFrame;
    }, keys.length === 1 ? `layer:${sceneId}:${id}:mediaFrame:${keys[0]}` : undefined);
  }
  /** Applies at once to the scene and to its live copies on Program and pinned outputs. */
  function updateLayerTracking(id: string, patch: Partial<LayerTracking>, sceneId = selectedScene.value?.id) {
    const layer = state.value?.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
    if (!sceneId || !layer || layer.locked) return Promise.resolve();
    const next: LayerTracking = { enabled: layer.tracking?.enabled ?? false, ...layer.tracking, ...patch };
    if (next.follow === 'normal') delete next.follow;
    return command({ type: 'set-layer-tracking', sceneId, layerId: id, tracking: !next.enabled && !next.follow ? null : next });
  }
  function applyLayerFramePreset(id: string, preset: FrameAspectPreset, sceneId = selectedScene.value?.id, preserveFit = false) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      const patch = frameAspectPresetPatch(layer, preset, preserveFit);
      Object.assign(layer, patch);
      if (patch.crop === null) delete layer.crop;
    });
  }
  function resetLayerCropAndFrame(id: string, sceneId = selectedScene.value?.id) {
    return edit(draft => {
      const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === id);
      if (!layer || layer.locked) return;
      delete layer.crop;
      delete layer.mediaFrame;
    });
  }
  function removeLayer(id: string) {
    const sceneId = selectedScene.value?.id;
    return edit(d => {
      const scene = d.scenes.find(s => s.id === sceneId);
      const layer = scene?.layers.find(l => l.id === id);
      if (!scene || !layer || layer.locked) return;
      scene.layers = scene.layers.filter(l => l.id !== id);
      if (selectedLayerId.value === id && state.value?.previewSceneId === sceneId) selectedLayerId.value = null;
      if (croppingLayerId.value === id && state.value?.previewSceneId === sceneId) croppingLayerId.value = null;
    });
  }
  function moveLayer(id: string, step: number) {
    return arrangeLayer(id, step > 0 ? 'forward' : 'backward');
  }
  function copyLayer(id: string, sceneId = selectedScene.value?.id) {
    const entry: LayerClipboardEntry = { layer: null, pending: true };
    layerClipboard.value = entry;
    // Copy is a read barrier: a subsequent live control edit must not be
    // coalesced across it and change what the user chose to copy.
    pendingEdits.clear();
    return enqueue(async () => {
      const scene = state.value?.scenes.find(item => item.id === sceneId);
      const layer = scene?.layers.find(item => item.id === id);
      entry.pending = false;
      if (!layer) {
        entry.error = scene ? 'This layer was removed. Choose another layer to copy.' : 'This scene was removed. Choose another scene to copy from.';
        if (layerClipboard.value === entry) layerClipboard.value = { ...entry };
        throw new Error(entry.error);
      }
      entry.layer = structuredClone(layer);
      if (layerClipboard.value === entry) {
        layerClipboard.value = { ...entry };
        toast.success('Layer copied. Choose a scene and paste.');
      }
    });
  }
  async function pasteLayer(sceneId = pendingPreviewSelection?.id ?? selectedScene.value?.id) {
    const entry = layerClipboard.value;
    // Ready copies are frozen at invocation. A pending copy is read only when
    // its preceding queued operation has completed; later copies cannot win.
    const snapshot = entry?.layer ? structuredClone(entry.layer) : null;
    const pastedId = shortId('layer');
    let pasted = false;
    await edit(draft => {
      const copied = snapshot ?? entry?.layer;
      if (!copied) throw new Error(entry?.error ? 'That layer could not be copied. Copy it again before pasting.' : 'Copy a layer first, then choose a scene and paste.');
      const scene = draft.scenes.find(item => item.id === sceneId);
      if (!scene) throw new Error('This scene is no longer available. Choose another scene before pasting.');
      if (scene.layers.length >= 40) throw new Error('This scene already has 40 layers. Remove a layer or choose another scene.');
      if (copied.kind === 'source' && !draft.sources.some(source => source.id === copied.sourceId)) {
        throw new Error('The copied layer’s source was removed. Add the source again, then copy its layer.');
      }
      scene.layers.push({ ...structuredClone(copied), id: pastedId });
      pasted = true;
    });
    if (pasted && state.value?.previewSceneId === sceneId) selectedLayerId.value = pastedId;
  }
  async function duplicateLayer(id: string) {
    const sceneId = selectedScene.value?.id;
    const duplicateId = shortId('layer');
    let duplicated = false;
    await edit(d => {
      const scene = d.scenes.find(s => s.id === sceneId);
      const index = scene?.layers.findIndex(l => l.id === id) ?? -1;
      if (!scene || index < 0) return;
      if (scene.layers.length >= 40) throw new Error('A scene can contain up to 40 layers.');
      const original = scene.layers[index];
      const layer = { ...structuredClone(original), id: duplicateId, name: `${original.name.slice(0, 95)} copy`, locked: false,
        x: Math.min(100, original.x + 2), y: Math.min(100, original.y + 2) };
      scene.layers.splice(index + 1, 0, layer);
      duplicated = true;
    });
    if (duplicated && state.value?.previewSceneId === sceneId) selectedLayerId.value = duplicateId;
  }
  function reorderLayer(id: string, targetId: string, placement: 'before' | 'after') {
    const sceneId = selectedScene.value?.id;
    return edit(d => {
      const scene = d.scenes.find(s => s.id === sceneId);
      if (scene) scene.layers = reorderLayers(scene.layers, id, targetId, placement);
    });
  }
  function arrangeLayer(id: string, action: LayerArrangeAction) {
    const sceneId = selectedScene.value?.id;
    return edit(d => {
      const scene = d.scenes.find(s => s.id === sceneId);
      if (scene) scene.layers = arrangeLayers(scene.layers, id, action);
    });
  }
  function transformLayer(id: string, transform: (layer: SceneLayer) => Partial<SceneLayer>, historyKey?: string) {
    const sceneId = selectedScene.value?.id;
    return edit(d => {
      const layer = d.scenes.find(s => s.id === sceneId)?.layers.find(l => l.id === id);
      if (layer && !layer.locked) Object.assign(layer, transform(layer));
    }, undefined, historyKey);
  }
  function alignLayer(id: string, alignment: LayerAlignment) { return transformLayer(id, layer => layerAlignment(layer, alignment)); }
  function presetLayer(id: string, preset: LayerPreset) {
    return transformLayer(id, layer => {
      const source = state.value?.sources.find(item => item.id === layer.sourceId);
      const notes = source?.kind === 'channel' && useContentStore().channels.find(channel => channel.id === source.channelId)?.kind === 'notes';
      return notes ? notesLayerPreset(layer, preset) : layerPreset(layer, preset);
    });
  }
  // A burst of arrow-key nudges is one undo step.
  function nudgeLayer(id: string, dx: number, dy: number) {
    return transformLayer(id, layer => nudgeLayerGeometry(layer, dx, dy), `nudge:${selectedScene.value?.id}:${id}`);
  }
  async function addSource(source: StudioSource) {
    const sceneId = selectedScene.value?.id;
    // New inputs are opt-in audio. Importing a video or connecting a camera
    // must never interrupt the main feed, even through another creation path.
    const safeSource = { ...source, audio: { ...source.audio, muted: true } };
    const channelKind = source.kind === 'channel' ? useContentStore().content?.channels.find(c => c.id === source.channelId)?.kind : undefined;
    const textChannel = ['scripture', 'lyrics'].includes(channelKind ?? '');
    const notesChannel = channelKind === 'notes';
    const timerChannel = channelKind === 'timer';
    const layer = newLayer({ name: source.name, kind: 'source', sourceId: source.id, x: 0, y: 0, width: 100, height: 100,
      ...(timerChannel ? { channelStyle: 'overlay' as const, x: 8, y: 72, width: 42, height: 16, background: '#00000000' } : {}),
      ...(textChannel ? { channelStyle: 'overlay' as const, fontSize: 68 } : {}),
      ...(notesChannel ? { channelStyle: 'slide' as const, fontSize: 54, background: '#11151be6', align: 'left' as const } : {}) });
    await edit(d => {
      d.sources.push(safeSource);
      const scene = d.scenes.find(s => s.id === sceneId);
      if (scene && !['audio', 'microphone'].includes(source.kind)) {
        // Text sources belong above the camera; new media backgrounds stay
        // behind existing text and graphics. Operators can reorder either.
        if (textChannel || notesChannel || timerChannel) scene.layers.push(layer);
        else scene.layers.unshift(layer);
      }
    });
  }
  function disconnectSource(id: string) {
    const capture = captures.get(id); if (!capture) return;
    captures.delete(id); capture.peer?.close(); capture.stream.getTracks().forEach(t => { t.onended = null; t.stop(); });
    connectedSources.value = [...captures.keys()]; signal.send({ t: 'unpublish', sourceId: id });
    const { [id]: _released, ...others } = ownMicrophones.value; ownMicrophones.value = others;
  }
  /** Operators see which device they hear, in every Studio window. */
  function nameMicrophone(id: string) {
    const source = state.value?.sources.find(item => item.id === id), track = liveAudio(captures.get(id)?.stream);
    const microphone = track && source && ['camera', 'microphone'].includes(source.kind) && id !== presentationMusicId ? soundName(track.label) : '';
    ownMicrophones.value = { ...ownMicrophones.value, [id]: microphone };
    shareMicrophone(id);
  }
  function shareMicrophone(id: string) { signal.send({ t: 'microphone', sourceId: id, microphone: ownMicrophones.value[id] ?? '' }); }
  const liveAudio = (stream?: MediaStream) => stream?.getAudioTracks().find(track => track.readyState === 'live');
  /** The camera and format an input sends; '' for one that is only a microphone. */
  function pictureOf(stream?: MediaStream) {
    const track = stream?.getVideoTracks().find(item => item.readyState === 'live');
    const { deviceId, width, height, frameRate } = track?.getSettings() ?? {};
    return track ? deviceId ? `${deviceId} ${width}x${height} ${frameRate}` : track.id : '';
  }
  // Read-only access for muted local animation rehearsals. Preview components
  // must never stop these tracks: their lifetime belongs to the publisher.
  function sourceStream(id: string) { return captures.get(id)?.stream ?? null; }
  function cameraStreams() { return [...captures.values()].map(capture => capture.stream).filter(stream => stream.getVideoTracks().some(track => track.readyState === 'live')); }
  function rememberedInputSelection(id: string): InputSelection {
    try {
      const saved = JSON.parse(localStorage.getItem(`lumen:input:${id}`) ?? '{}');
      return {
        videoDeviceId: typeof saved?.videoDeviceId === 'string' ? saved.videoDeviceId : undefined,
        audioDeviceId: typeof saved?.audioDeviceId === 'string' ? saved.audioDeviceId : undefined,
        includeAudio: typeof saved?.includeAudio === 'boolean' ? saved.includeAudio : false,
        width: Number.isInteger(saved?.width) && saved.width > 0 ? saved.width : undefined,
        height: Number.isInteger(saved?.height) && saved.height > 0 ? saved.height : undefined,
        frameRate: typeof saved?.frameRate === 'number' && Number.isFinite(saved.frameRate) && saved.frameRate > 0 ? saved.frameRate : undefined,
      };
    } catch { return {}; }
  }
  /** Device IDs remain local to the browser that supplies this source. */
  function inputSelection(id: string): InputSelection {
    const saved = rememberedInputSelection(id), stream = sourceStream(id);
    if (!stream) return saved;
    const video = stream.getVideoTracks().find(track => track.readyState === 'live');
    const audio = stream.getAudioTracks().find(track => track.readyState === 'live');
    return {
      ...saved,
      videoDeviceId: video?.getSettings().deviceId || saved.videoDeviceId,
      audioDeviceId: audio?.getSettings().deviceId || saved.audioDeviceId,
      includeAudio: !!audio,
    };
  }
  function rememberInputSelection(id: string, selection: InputSelection) {
    try { localStorage.setItem(`lumen:input:${id}`, JSON.stringify(selection)); } catch { /* private browsing */ }
  }
  function publishCapture(id: string, stream: MediaStream) {
    if (captures.get(id)?.stream === stream) return;
    disconnectSource(id);
    captures.set(id, { stream, peer: null }); connectedSources.value = [...captures.keys()];
    inputMonitor.ensureRunning();
    for (const track of stream.getTracks()) releaseWithDevice(id, stream, track);
    signal.send({ t: 'publish', sourceId: id });
    nameMicrophone(id);
  }
  function releaseWithDevice(id: string, stream: MediaStream, track: MediaStreamTrack) {
    track.onended = () => {
      // An event queued by the previous input must not release its replacement.
      if (captures.get(id)?.stream === stream && stream.getTracks().includes(track)) disconnectSource(id);
    };
  }
  /** Gives a connected input another microphone. Its picture keeps running, so
   * nothing blinks on Program, in a recording or in the stream. */
  async function changeMicrophone(id: string, audioDeviceId: string) {
    const capture = captures.get(id);
    if (!capture) throw new Error('Connect this input on this computer first.');
    const track = liveAudio(await openDeviceCapture('microphone', { audioDeviceId }))!;
    if (captures.get(id) !== capture) { track.stop(); throw new Error('This input was disconnected. Connect it and try again.'); }
    rememberInputSelection(id, { ...rememberedInputSelection(id), audioDeviceId: track.getSettings().deviceId || audioDeviceId, includeAudio: true });
    await replaceSound(id, track);
  }
  async function replaceSound(id: string, track: MediaStreamTrack) {
    const { stream, peer } = captures.get(id)!, previous = stream.getAudioTracks();
    for (const old of previous) stream.removeTrack(old);
    stream.addTrack(track); releaseWithDevice(id, stream, track); nameMicrophone(id);
    const sender = peer?.pc.getSenders().find(item => item.track?.kind === 'audio');
    const replaced = await sender?.replaceTrack(track).then(() => true, () => false);
    for (const old of previous) old.stop();
    // A picture that had no sound yet, or a connection that refused the change, is
    // sent again. Without a connection the engine takes the new sound when it starts.
    if (peer && !replaced && captures.get(id)?.peer === peer) signal.send({ t: 'publish', sourceId: id });
  }
  // Presentation music is a captured audio input, not another independent file
  // player. Program receives the exact transport, fades and volume the operator
  // controls, and the existing Main bus applies its mute/volume once.
  const presentationMusicId = 'lumen_presentation_music';
  let musicPublication: Promise<void> | null = null;
  watch([() => identity.me?.id, () => identity.can('*', 'author')], () => {
    disconnectSource(presentationMusicId);
  });
  async function publishPresentationMusic(stream: MediaStream) {
    if (musicPublication) return musicPublication;
    musicPublication = (async () => {
      const operator = identity.me?.id;
      const authorize = () => {
        if (!operator || identity.me?.id !== operator || !identity.can('*', 'author')) {
          disconnectSource(presentationMusicId);
          throw new Error('Sending music to Program requires production operator access.');
        }
      };
      authorize();
      if (!stream.getAudioTracks().some(track => track.readyState === 'live')) throw new Error('The presentation music input is unavailable.');
      if (!state.value) await load();
      authorize();
      if (!state.value) throw new Error('Program is unavailable. Try again when the station is connected.');
      const existing = state.value.sources.find(source => source.id === presentationMusicId);
      if (existing && existing.kind !== 'microphone') throw new Error('The presentation music input has an incompatible type.');
      if (!existing) await edit(draft => {
        if (!draft.sources.some(source => source.id === presentationMusicId)) draft.sources.push({
          id: presentationMusicId, name: 'Presentation music', kind: 'microphone', loop: false,
          audio: { volume: 1, muted: false, mode: 'always', delayMs: 0 },
        });
      });
      authorize();
      // Clone so disconnecting/reconnecting Studio never ends the music player's
      // original destination track. A paused music player sends silence.
      if (!captures.has(presentationMusicId)) publishCapture(presentationMusicId,
        new MediaStream(stream.getAudioTracks().map(track => track.clone())));
      try {
        if (!statusLoaded.value) await refreshStatus();
        if (!statusLoaded.value) throw new Error('Could not verify the engine. Try again when the station is connected.');
        if (status.value.state !== 'running') acceptStatus(await studioApi.start());
        authorize();
      } catch (error) { disconnectSource(presentationMusicId); throw error; }
    })().finally(() => { musicPublication = null; });
    return musicPublication;
  }
  async function connectSource(source: StudioSource, videoDeviceId?: string, audioDeviceId?: string, includeAudio?: boolean, preparedStream?: MediaStream, format?: Pick<InputSelection, 'width' | 'height' | 'frameRate'>) {
    if (source.id === presentationMusicId) throw new Error('Use Play in the presentation music player to connect this input.');
    if (!navigator.mediaDevices) throw new Error('Device access requires localhost or HTTPS.');
    // Device IDs belong to this browser, not the shared production document.
    // Remember explicit selections so reconnecting Camera 2 cannot silently
    // replace it with the default camera (or lose its enabled audio track).
    const saved = rememberedInputSelection(source.id);
    videoDeviceId ??= saved.videoDeviceId;
    audioDeviceId ??= saved.audioDeviceId;
    includeAudio ??= saved.includeAudio ?? false;
    const selectedFormat = { width: (format ?? saved).width, height: (format ?? saved).height, frameRate: (format ?? saved).frameRate };
    const remember = () => rememberInputSelection(source.id, { videoDeviceId, audioDeviceId, includeAudio, ...selectedFormat });
    // Keep the explicit selection even if the first attempt is denied or busy.
    // The saved source's Connect action must retry that card, not the default.
    remember();
    const stream = preparedStream ?? (source.kind === 'screen' ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }) :
      await openDeviceCapture(source.kind === 'camera' ? 'camera' : 'microphone', { videoDeviceId, audioDeviceId, includeAudio, ...selectedFormat }));
    // Resolve "Default" to the actual device for subsequent reconnects. A
    // removed HDMI adapter must never turn a saved camera into the laptop cam.
    videoDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId || videoDeviceId;
    audioDeviceId = stream.getAudioTracks()[0]?.getSettings().deviceId || audioDeviceId;
    remember();
    publishCapture(source.id, stream);
  }
  /** The caller stages an independent input; Save transfers ownership here.
   * Cancel never reaches this method, and failed saves retain the old publisher. */
  async function saveSourceProperties(id: string, patch: Partial<StudioSource>, replacement?: { stream: MediaStream; selection?: InputSelection }) {
    const previousStream = sourceStream(id);
    const validate = (source?: StudioSource) => {
      if (!source) throw new Error('This source no longer exists. Close Properties and choose another source.');
      if ((patch.id !== undefined && patch.id !== id) || (patch.kind !== undefined && patch.kind !== source.kind)) {
        throw new Error('A source’s identity and type cannot be changed in Properties.');
      }
      if (replacement) {
        if (!['camera', 'screen', 'microphone'].includes(source.kind)) throw new Error('This source cannot use a live input.');
        const video = replacement.stream.getVideoTracks().some(track => track.readyState === 'live');
        const audio = replacement.stream.getAudioTracks().some(track => track.readyState === 'live');
        if ((source.kind === 'microphone' ? !audio : !video) || (source.kind === 'camera' && replacement.selection?.includeAudio && !audio)) {
          throw new Error('The selected input stopped before it could be saved. Preview it again and retry.');
        }
      }
      return source;
    };
    try {
      validate(state.value?.sources.find(source => source.id === id));
      const changes = structuredClone(patch);
      await edit(draft => {
        const source = validate(draft.sources.find(source => source.id === id));
        Object.assign(source, changes, { id, kind: source.kind });
      });
      const source = validate(state.value?.sources.find(source => source.id === id));
      if (replacement) {
        const { stream } = replacement;
        const selection = { ...rememberedInputSelection(id), ...replacement.selection };
        selection.videoDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId || selection.videoDeviceId;
        selection.audioDeviceId = stream.getAudioTracks()[0]?.getSettings().deviceId || selection.audioDeviceId;
        selection.includeAudio = stream.getAudioTracks().some(track => track.readyState === 'live');
        // When only the sound changed, the picture that is already on air stays.
        const current = captures.get(id)?.stream, track = liveAudio(stream);
        if (track && liveAudio(current) && source.kind !== 'screen' && pictureOf(stream) === pictureOf(current)) {
          stream.getVideoTracks().forEach(item => item.stop());
          await replaceSound(id, track);
        } else publishCapture(id, stream);
        rememberInputSelection(id, selection);
      }
    } catch (error) {
      if (replacement && replacement.stream !== previousStream) replacement.stream.getTracks().forEach(track => track.stop());
      throw error;
    }
  }
  async function removeSource(id: string) {
    // Removing a source also changes any committed Program or pinned picture.
    // The server applies all references in one deliberate command.
    await command({ type: 'remove-source', sourceId: id });
    disconnectSource(id);
    try { localStorage.removeItem(`lumen:input:${id}`); } catch { /* storage unavailable */ }
  }
  function updateSource(id: string, patch: Partial<StudioSource>) { return edit(d => { const source = d.sources.find(s => s.id === id); if (source) Object.assign(source, patch); }); }
  function updateSourceSlideshow(id: string, patch: Partial<SlideshowConfig>) {
    return edit(d => {
      const source = d.sources.find(s => s.id === id);
      if (source?.kind === 'slideshow' && source.slideshow) {
        source.slideshow = { ...source.slideshow, ...patch };
      }
    });
  }
  function stepSlideshow(id: string, action: -1 | 1 | { slideId: string }) {
    return edit(d => {
      const source = d.sources.find(s => s.id === id);
      if (source?.kind !== 'slideshow') return;
      const current = source.playback ?? { paused: false, restart: 0 };
      const nextStep = (current.step ?? 0) + 1;
      if (typeof action === 'number') {
        source.playback = {
          paused: current.paused,
          restart: current.restart,
          step: nextStep,
          stepDirection: action,
        };
      } else {
        source.playback = {
          paused: current.paused,
          restart: current.restart,
          step: nextStep,
          targetSlideId: action.slideId,
        };
      }
    });
  }
  async function toggleEngine() {
    if (engineBusy.value) return;
    engineBusy.value = true;
    try {
      if (!statusLoaded.value) await refreshStatus();
      if (!statusLoaded.value) throw new Error('Could not verify the engine. Try again when the station is connected.');
      acceptStatus(status.value.state === 'running' ? await studioApi.stop() : await studioApi.start());
    }
    catch (e) { toast.error((e as Error).message); await refreshStatus(); }
    finally { engineBusy.value = false; }
  }
  async function refreshRecordings() {
    if(recordingsRead)return recordingsRead;
    const generation=readGeneration;
    const request=studioRequest<StudioRecording[]>('/recordings',{signal:AbortSignal.timeout(8000)})
      .then(value=>{if(generation===readGeneration)recordings.value=value;}).catch(()=>{})
      .finally(()=>{if(recordingsRead===request)recordingsRead=undefined;});
    recordingsRead=request;return request;
  }
  async function setRecording(action: 'start' | 'stop', id?: string) {
    if (recordingBusy.value) return false;
    recordingBusy.value = true;
    try {
      acceptStatus(await studioApi.status());
      if (action === 'stop') {
        if (!id || status.value.recording?.id !== id) throw new Error('Recording changed. Review its current status before stopping.');
        await studioApi.stopRecording(id);
      } else if (!status.value.recording) {
        await studioApi.record(`Service ${new Date().toLocaleString().replace(/[/,:]/g, '-')}`);
      }
      acceptStatus(await studioApi.status()); await refreshRecordings();
      return true;
    } catch (e) { toast.error((e as Error).message); return false; }
    finally { recordingBusy.value = false; }
  }
  async function recoverRecording(id: string) { try { await studioApi.recover(id); await refreshRecordings(); } catch (e) { toast.error((e as Error).message); } }
  window.addEventListener('beforeunload', e => {
    if (captures.size) { e.preventDefault(); e.returnValue = ''; }
  });
  return { state, status, statusLoaded, loading, loadError, statusError, ensureLoaded, saving, recordings, engineBusy, recordingBusy, selectedLayerId, croppingLayerId, selectedScene, selectedLayer, connectedSources, microphones, inputHealth, inputWarnings, animationPresets, canPasteLayer, copiedLayerName,
    load, edit, undo: () => stepHistory('undo'), redo: () => stepHistory('redo'), command, takeChannel, linkChannelScene, selectScene, reorderScene, addScene, addSceneFromTemplate, removeScene, updateScene, addLayer, updateLayer, updateLayerScripture, updateScriptureElement, updateLayerLyrics, updateLyricsElement, updateLayerMediaBackground, updateLayerTextEffect, updateLayerTextPadding, updateLayerCrop, updateLayerMediaFrame, updateLayerTracking, applyLayerFramePreset, resetLayerCropAndFrame, removeLayer, moveLayer, copyLayer, pasteLayer, duplicateLayer, reorderLayer, arrangeLayer, alignLayer, presetLayer, nudgeLayer, addSource, removeSource, updateSource, updateSourceSlideshow, stepSlideshow,
    connectSource, disconnectSource, changeMicrophone, sourceStream, cameraStreams, inputSelection, saveSourceProperties, setMainAudio, setMorphOnFade, publishPresentationMusic, toggleEngine, refreshRecordings, startRecording: () => setRecording('start'), stopRecording: (id: string) => setRecording('stop', id), recoverRecording,
    saveAnimationPreset, renameAnimationPreset, deleteAnimationPreset, applyAnimationPreset };
});
