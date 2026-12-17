import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { useStudioStore } from '@/stores/studio';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { studioApi } from '@/lib/studio/api';
import { channelSceneFallback } from '@/lib/studio/channel-program';
import { flushWs } from '@/lib/ws';
import { linkedChannelScene } from '../../../shared/channel-scenes.js';
import type { ProductionState, StudioScene } from '../../../shared/production';

const CURRENT = '@current-program', FULLSCREEN = '@fullscreen';
export interface ChannelPresentationTarget { id: string; label: string }
export interface ChannelPresentationRequest { channelId: string; targetId: string }

/** Match by actual, visible source usage, never by a scene's display name. */
export function sceneShowsChannel(state: ProductionState, scene: StudioScene | null | undefined, channelId: string): boolean {
  return !!scene?.layers.some(layer => layer.kind === 'source' && layer.visible && layer.opacity > 0
    && layer.width > 0 && layer.height > 0 && layer.x < 100 && layer.y < 100
    && layer.x + layer.width > 0 && layer.y + layer.height > 0
    && state.sources.some(source => source.id === layer.sourceId && source.kind === 'channel' && source.channelId === channelId));
}

/** Explicit operator action: route a saved channel cue without leaving its editor. */
export function useChannelPresenter(channelId: MaybeRefOrGetter<string | undefined>) {
  const studio = useStudioStore(), content = useContentStore(), engines = useEnginesStore();
  const identity = useIdentityStore(), presence = usePresenceStore();
  const busy = ref(false), chosenTarget = ref('');
  const channel = computed(() => content.channels.find(item => item.id === toValue(channelId)));
  const canPresent = computed(() => !!channel.value && identity.isAuthenticated
    && identity.can('*', 'author') && identity.can(channel.value.id, 'author')
    && !presence.controlledByOther(channel.value.id));
  const onProgram = computed(() => !!studio.state && !!channel.value && sceneShowsChannel(studio.state, studio.state.program, channel.value.id));
  const scenes = computed(() => studio.state && channel.value
    ? studio.state.scenes.filter(scene => sceneShowsChannel(studio.state!, scene, channel.value!.id)) : []);
  const targets = computed<ChannelPresentationTarget[]>(() => [
    ...(onProgram.value ? [{ id: CURRENT, label: 'Current Program' }] : []),
    ...scenes.value.map(scene => ({ id: scene.id, label: scene.name })),
    { id: FULLSCREEN, label: 'Full screen' },
  ]);
  // The scene linked to the channel's Send to Program, or a single existing
  // composition, is useful immediately. Otherwise several compositions need an
  // operator choice; never guess between e.g. full screen and lower third.
  const linked = computed(() => channel.value ? linkedChannelScene(studio.state, channel.value.id) : null);
  const defaultTarget = computed(() => onProgram.value ? CURRENT
    : linked.value && scenes.value.some(scene => scene.id === linked.value!.id) ? linked.value.id
    : scenes.value.length === 1 ? scenes.value[0]!.id : scenes.value.length === 0 ? FULLSCREEN : '');
  const targetId = computed({
    get: () => chosenTarget.value && targets.value.some(target => target.id === chosenTarget.value)
      ? chosenTarget.value : defaultTarget.value,
    set: value => { chosenTarget.value = value; },
  });
  const targetLabel = computed(() => targets.value.find(target => target.id === targetId.value)?.label ?? 'Choose a scene');
  const requiresTarget = computed(() => !targetId.value);
  watch(() => toValue(channelId), () => { chosenTarget.value = ''; }, { flush: 'sync' });

  function validate(request: ChannelPresentationRequest) {
    if (!canPresent.value || request.channelId !== channel.value?.id) throw new Error('This channel is no longer available to present.');
    if (!studio.state) throw new Error('Program is unavailable. Please reconnect and try again.');
    if (request.targetId === CURRENT) {
      if (!sceneShowsChannel(studio.state, studio.state.program, request.channelId))
        throw new Error('Program has changed. Choose a scene before presenting this note.');
    } else if (request.targetId !== FULLSCREEN) {
      const scene = studio.state.scenes.find(scene => scene.id === request.targetId);
      if (!sceneShowsChannel(studio.state, scene, request.channelId))
        throw new Error('That scene no longer shows this channel. Choose another scene.');
    }
  }

  // Capture and validate BEFORE saving the draft so a missing scene choice
  // cannot unexpectedly commit a note without presenting it.
  async function prepare(): Promise<ChannelPresentationRequest> {
    if (busy.value) throw new Error('A presentation is already in progress.');
    if (!studio.state) await studio.load();
    if (!targetId.value) throw new Error('Choose a scene for this note.');
    const request = { channelId: toValue(channelId) ?? '', targetId: targetId.value };
    validate(request);
    return request;
  }

  async function present(itemId: string, request: ChannelPresentationRequest, isCurrent: () => boolean = () => true): Promise<void> {
    if (busy.value) throw new Error('A presentation is already in progress.');
    busy.value = true;
    try {
      const check = () => {
        if (!isCurrent()) throw new Error('The open note changed. Present it again from its workspace.');
        validate(request);
      };
      check();
      const engine = engines.engineFor(request.channelId);
      const index = engine?.items.value.findIndex(item => item.id === itemId) ?? -1;
      if (!engine || index < 0) throw new Error('The saved slide could not be found. Update it before presenting.');
      const sceneId = request.targetId;
      check();
      // This is a manual cue: existing engine behaviour disarms Notes Auto
      // publish while retaining the linked transcript and audio session.
      engine.setMode('manual');
      engine.jumpTo(index);
      if (engine.blanked.value) engine.toggleBlank();
      engine.sendState(true);
      await flushWs();
      check();
      // Full screen uses the station's own choice: a scene that shows the
      // channel across the canvas, or a new one it makes and links.
      const selected = channel.value!;
      if (sceneId === FULLSCREEN) await studio.takeChannel(selected.id, latest => ({ transition: 'cut', fullScreen: true, fallback: channelSceneFallback(selected, latest, content.channels) }));
      else if (sceneId !== CURRENT) await studio.command({ type: 'take', sceneId, transition: 'cut', swapPreview: false });
      if (studio.status.state !== 'running') {
        studio.status = await studioApi.start();
        if (studio.status.state !== 'running') throw new Error('The note is ready, but the output engine did not start. Try Present now again.');
      }
    } finally { busy.value = false; }
  }

  return { busy, canPresent, onProgram, targets, targetId, targetLabel, requiresTarget, prepare, present };
}
