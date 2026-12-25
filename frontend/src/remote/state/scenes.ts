import { computed, ref, watch } from 'vue';
import type { RemoteScene } from '../../../../shared/remote-control.js';
import { words } from '../words';
import { useDesk, type How } from './desk';
import { REST_SEND, REST_TAKE } from './locks';

/** Preview is this phone's own: nothing here moves Studio's. */
export function useScenes() {
  const desk = useDesk(), { client, place, settings } = desk;
  const scenes = computed(() => client.sections.scenes ?? []);
  const program = computed(() => client.sections.program ?? { sceneId: null, name: '', run: '' });
  const preview = computed(() => scenes.value.find(scene => scene.id === place.preview) ?? null);
  /** Changes when a tile may be somewhere else. A new name doesn't count. */
  const order = computed(() => scenes.value.map(scene => scene.id).join('\n'));
  const off = computed(() => desk.off('scenes') || client.sections.engine?.state !== 'on');
  // While taps go live, a finger that is on its way meant the scene that was there a moment ago.
  watch(order, () => { if (desk.taps.value === 'scenes') desk.locks.rest('scenes', REST_SEND); }, { flush: 'sync' });
  /** Runs for the length of a fade that is longer than the buttons rest anyway. */
  const fading = ref(0);

  function take(how: How, scene: RemoteScene, button: string = how) {
    const before = program.value.sceneId, ms = settings.fade, fades = how === 'fade';
    return desk.live({
      button, area: 'scenes', action: { do: 'take', scene: scene.id, how, ...(fades && { ms }), saw: program.value.run },
      rest: Math.max(REST_TAKE, fades ? ms : 0), done: () => words.isLive(scene.name),
      ok() {
        // Like a switcher: what was on Program is ready to come back. A scene picked meanwhile stays.
        const swap = () => { if (before && before !== scene.id && (place.preview === scene.id || desk.taps.value) && scenes.value.some(item => item.id === before)) place.preview = before; };
        // The answer can be here first. While Program still shows the old one, a second press must not bring that back.
        if (program.value.sceneId === scene.id) swap();
        else { const stop = watch(() => program.value.sceneId, now => { stop(); if (now === scene.id) { swap(); desk.locks.rest('scenes', REST_TAKE); } }, { flush: 'sync' }); }
        if (fades && ms > REST_TAKE) { fading.value = ms; setTimeout(() => { fading.value = 0; }, ms); }
      },
    });
  }
  function pick(scene: RemoteScene) {
    if (desk.taps.value !== 'scenes') place.preview = scene.id;
    else if (!off.value) void take(desk.how.value, scene, scene.id);
  }
  return { desk, scenes, program, preview, order, off, fading, take, pick };
}
