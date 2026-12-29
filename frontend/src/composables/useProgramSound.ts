import { computed, ref, shallowRef, watch, type Ref, type UnwrapNestedRefs } from 'vue';
import { toast } from 'vue-sonner';
import { useTrackLevel } from '@/composables/useTrackLevel';
import { sourceAudioWeight } from '@/lib/studio/audio-routing';
import { betterSound, soundName } from '@/lib/studio/input-sound';
import { sceneSourceWeights } from '@/lib/studio/transition';
import { useStudioStore } from '@/stores/studio';
import type { StudioSource } from '../../../shared/production';

const live = (tracks: MediaStreamTrack[]) => tracks.find(track => track.readyState === 'live');
const isInput = (source: StudioSource) => ['camera', 'microphone'].includes(source.kind) && source.id !== 'lumen_presentation_music';

/** What a recording or a stream hears: the real device behind it, how loud it
 * is, and what stands in the way. Listens only while `active`. */
export function useProgramSound(active: Ref<boolean>) {
  const studio = useStudioStore();
  const running = computed(() => studio.status.state === 'running');
  const main = computed(() => studio.state?.sources.find(source => source.id === studio.state?.mainAudioSourceId));
  // Without Main audio, the connected cameras and microphones that Program plays.
  const heard = computed(() => {
    if (main.value) return [main.value];
    const scene = sceneSourceWeights([{ scene: studio.state?.program ?? null, weight: 1 }]);
    return studio.state?.sources.filter(source => isInput(source) && !!studio.microphones[source.id] && !source.audio.muted
      && source.audio.volume > 0 && sourceAudioWeight(source, null, true, true, 0, scene.get(source.id) ?? 0) > 0) ?? [];
  });
  const nameOf = (source: StudioSource) => studio.microphones[source.id] || soundName(source.name);
  const name = computed(() => [...new Set(heard.value.map(nameOf))].join(', ') || 'Program audio mix');
  const label = computed(() => !main.value ? 'Audio' : nameOf(main.value) === soundName(main.value.name) ? 'Main audio' : `Main audio · ${soundName(main.value.name)}`);

  // Inputs that this window captures. Their names change whenever their tracks do;
  // a different name means that Program hears another window's input instead.
  const captures = computed(() => !active.value ? [] : heard.value.filter(isInput).flatMap(source => {
    const microphone = studio.microphones[source.id] ?? '', stream = studio.sourceStream(source.id), sound = stream && live(stream.getAudioTracks());
    if (!stream || microphone !== (sound ? soundName(sound.label) : '')) return [];
    return [{ source, sound, camera: live(stream.getVideoTracks())?.getSettings().deviceId }];
  }));
  const sound = computed(() => captures.value.length === 1 ? captures.value[0].sound ?? undefined : undefined);
  // The engine measures what a recording gets. Before it starts, listen here.
  const measured = useTrackLevel(computed(() => running.value ? undefined : sound.value));
  const level = computed(() => running.value ? studio.status.levels[main.value?.id ?? 'master'] ?? 0 : sound.value ? measured.value : null);

  const problem = computed(() => {
    const source = main.value;
    if (!source) return '';
    if (captures.value.length && !sound.value) return `Include audio is off for ${soundName(source.name)}.`;
    const state = running.value ? studio.status.sources[source.id] ?? 'missing' : studio.microphones[source.id] ? 'ready' : 'missing';
    // An input of this window may still be on its way to an engine that just started.
    if (state === 'error' || (state === 'missing' && isInput(source) && !sound.value)) {
      return studio.status.sourceErrors[source.id] || `${soundName(source.name)} is not connected. Connect it in Sources.`;
    }
    return source.audio.muted || source.audio.volume <= 0 ? `${soundName(source.name)} is muted in the Audio mixer.` : '';
  });

  const devices = shallowRef<MediaDeviceInfo[]>([]), switching = ref(false);
  watch(() => captures.value.length > 0, (listening, _previous, cleanup) => {
    devices.value = [];
    if (!listening) return;
    let current = true;
    const list = () => navigator.mediaDevices.enumerateDevices().then(found => { if (current) devices.value = found; }, () => { /* The name and the level still show. */ });
    void list();
    navigator.mediaDevices.addEventListener('devicechange', list);
    cleanup(() => { current = false; navigator.mediaDevices.removeEventListener('devicechange', list); });
  }, { immediate: true });
  const better = computed(() => {
    for (const { source, sound: track, camera } of captures.value) {
      const deviceId = track?.getSettings().deviceId, device = deviceId ? betterSound(devices.value, deviceId, camera) : undefined;
      if (device) return { source, device };
    }
    return undefined;
  });
  async function useBetter() {
    if (!better.value || switching.value) return;
    const { source, device } = better.value;
    switching.value = true;
    try { await studio.changeMicrophone(source.id, device.deviceId); }
    catch (error) { toast.error((error as Error).message); }
    finally { switching.value = false; }
  }
  return { name, label, level, problem, better: computed(() => better.value ? soundName(better.value.device.label) : ''), switching, useBetter };
}
export type ProgramSound = UnwrapNestedRefs<ReturnType<typeof useProgramSound>>;
