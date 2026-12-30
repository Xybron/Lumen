import { computed, reactive, ref, toValue, type MaybeRefOrGetter } from 'vue';
import { useRouter } from 'vue-router';
import { useEventListener } from '@vueuse/core';
import { toast } from 'vue-sonner';
import { useStudioStore } from '@/stores/studio';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import { useWorshipStore } from '@/stores/worship';
import { studioApi } from '@/lib/studio/api';
import { channelSceneFallback, channelSceneTemplateName } from '@/lib/studio/channel-program';
import { sceneHasPendingChannelPublication } from '@/lib/studio/scene-shortcuts';
import { hasKeyboardPopup, isPrimaryKey } from '@/lib/keyboard-scope';
import { studioFadeDuration } from '@/composables/useStudioTransitions';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import { programChannelVisible } from '../../../shared/program-channel.js';
import { channelLayerArea, channelProgramScene, channelSceneName, channelScenes } from '../../../shared/channel-scenes.js';
import type { Channel } from '@/types';

// One Back per browser: the scene Program showed before the last Send to
// Program, offered while Program still shows what that send put there.
const lastSend = ref<{ channelId: string; to: string; from: string } | null>(null);

/** Send to Program for one channel page: state for its control and actions. */
export function useChannelProgram(source: MaybeRefOrGetter<Channel | null | undefined>) {
  const studio = useStudioStore(), content = useContentStore(), identity = useIdentityStore(), worship = useWorshipStore();
  const router = useRouter();
  const channel = computed(() => toValue(source) ?? null);
  const canOperate = computed(() => identity.can('*', 'author'));
  const target = computed(() => channel.value ? channelProgramScene(studio.state, channel.value.id) : null);
  const scenes = computed(() => channel.value ? channelScenes(studio.state, channel.value.id) : []);
  const visible = computed(() => !!channel.value && programChannelVisible(studio.state, channel.value.id));
  // Program keeps the scene as it was taken. A channel added to that scene since
  // then is not on Program yet, and sending takes the scene again.
  const missing = computed(() => !visible.value && !!target.value && channelLayerArea(studio.state!, target.value.scene, channel.value!.id) > 0);
  const live = computed(() => !!target.value && studio.state?.program?.id === target.value.scene.id && !studio.state?.channelInsert && !missing.value);
  // On Program inside a different scene, such as a camera with a lower third.
  const inside = computed(() => visible.value && !live.value ? studio.state?.program?.name ?? null : null);
  const sends = computed(() => target.value?.scene.name ?? (channel.value ? channelSceneName(channel.value.name) : ''));
  const templateName = computed(() => channel.value ? channelSceneTemplateName(channel.value.kind) : undefined);
  const busy = ref(false), starting = ref(false);
  const back = computed(() => {
    const last = lastSend.value;
    if (!last || last.channelId !== channel.value?.id || studio.state?.program?.id !== last.to) return null;
    return studio.state?.scenes.find(scene => scene.id === last.from) ?? null;
  });

  async function startEngine() {
    if (studio.status.state === 'running') return;
    starting.value = true;
    try { studio.status = await studioApi.start(); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'The engine did not start. Start it from the status bar.'); }
    finally { starting.value = false; }
  }

  /** Sends the linked scene, or `sceneId` once without changing the link. */
  async function send(sceneId?: string) {
    const selected = channel.value;
    if (!selected || busy.value || !canOperate.value || !sceneId && live.value) return;
    busy.value = true;
    try {
      if (!studio.state) await studio.load();
      const state = studio.state;
      if (!state) { toast.error('Program is unavailable. Reconnect to the station and try again.'); return; }
      const scene = sceneId ? state.scenes.find(item => item.id === sceneId) : target.value?.scene;
      if (worship.saving[selected.id] || sceneHasPendingChannelPublication(scene, state.sources, worship.saving)) {
        toast.info('Wait for Send live to finish, then send to Program again.');
        return;
      }
      const from = state.program && state.scenes.some(item => item.id === state.program?.id) ? state.program.id : null;
      const known = new Set(state.scenes.map(item => item.id));
      const fade = { transition: 'fade' as const, durationMs: studioFadeDuration() };
      try {
        if (sceneId) await studio.command({ type: 'take', sceneId, ...fade, swapPreview: false });
        else await studio.takeChannel(selected.id, latest => ({ ...fade, fallback: channelSceneFallback(selected, latest, content.channels) }));
      } catch { return; } // The store reports permission, revision and connection errors.
      const program = studio.state?.program;
      if (!program) return;
      lastSend.value = from && from !== program.id ? { channelId: selected.id, to: program.id, from } : null;
      const made = !known.has(program.id);
      toast.success(`${program.name} is on Program`, {
        description: !made ? undefined : templateName.value
          ? `No scene showed ${selected.name}, so Lumen made this one from the ${templateName.value} template and linked it.`
          : `No scene showed ${selected.name}, so Lumen made this full-screen scene and linked it.`,
        action: lastSend.value ? { label: 'Back', onClick: () => { void goBack(); } } : undefined,
      });
      await startEngine();
    } finally { busy.value = false; }
  }

  async function goBack() {
    const scene = back.value;
    if (!scene || busy.value || !canOperate.value) return;
    busy.value = true;
    try {
      await studio.command({ type: 'take', sceneId: scene.id, transition: 'fade', durationMs: studioFadeDuration(), swapPreview: false });
      lastSend.value = null;
    } catch { /* Reported by the store. */ }
    finally { busy.value = false; }
  }

  async function link(sceneId: string | null) {
    const selected = channel.value;
    if (!selected || !canOperate.value) return;
    try {
      await studio.linkChannelScene(selected.id, sceneId);
      toast.success(sceneId ? `${selected.name}’s Send to Program now sends ${studio.state?.scenes.find(scene => scene.id === sceneId)?.name ?? 'that scene'}.`
        : `${selected.name}’s Send to Program picks its scene automatically again.`);
    } catch { /* Reported by the store. */ }
  }

  function openInStudio(sceneId = target.value?.scene.id) {
    void navigateWorkspace(() => router.push(sceneId ? { path: '/studio', query: { scene: sceneId } } : '/studio'));
  }

  // Reactive, so a panel can share one instance with its button.
  return reactive({ channel, canOperate, target, scenes, visible, live, inside, sends, templateName, busy, starting, back, send, goBack, link, openInStudio });
}
export type ChannelProgram = ReturnType<typeof useChannelProgram>;

/** ⌘/Ctrl + Shift + Enter sends the page's channel to Program. It also works
 * from search fields, but never while a dialog, menu or text editor has focus. */
export function useChannelProgramShortcut(send: () => void, enabled: () => boolean = () => true) {
  useEventListener(window, 'keydown', (event: KeyboardEvent) => {
    if (!enabled() || event.repeat || !event.shiftKey || !isPrimaryKey(event, 'enter', true) || hasKeyboardPopup()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    event.preventDefault();
    event.stopPropagation();
    send();
  });
}
