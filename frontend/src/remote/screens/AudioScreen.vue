<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Volume2, VolumeX } from 'lucide-vue-next';
import ListRegion from '../components/ListRegion.vue';
import LiveButton from '../components/LiveButton.vue';
import ProgramThumb from '../components/ProgramThumb.vue';
import { useDesk } from '../state/desk';
import { useLayer } from '../state/layer';
import { REST_SEND } from '../state/locks';
import { stray } from '../state/press';
import { words } from '../words';

defineProps<{ picture: boolean }>();
const desk = useDesk(), { client } = desk, say = words.audio, large = ref(false);
useLayer(desk.layers, () => large.value, () => { large.value = false; });
const main = computed(() => client.sections.audio ?? null), off = computed(() => desk.off('audio'));
watch(() => main.value?.muted, () => desk.locks.rest('audio:muted', REST_SEND)); // The button says the opposite now.
const mute = (source: string, muted: boolean) => desk.live({ button: 'mute', area: 'audio', action: { do: 'audio', source, muted }, rest: REST_SEND, done: () => words.isMuted(muted) });

// The slider follows Lumen until a finger is on it, and says something only when that lifts.
// One change at a time is on its way. The newest goes out once that one is answered, so what the finger left is what counts.
const percent = computed(() => Math.round((main.value?.volume ?? 1) * 100)), volume = ref(percent.value), waits = computed(() => !!desk.locks.waiting('audio:volume'));
/** The input it is for: under a finger, and next to go out. Empty for a finger that came for something else. */
let held: string | null = null, next: string | null = null;
const follow = () => { if (!held && !next && !waits.value) volume.value = percent.value; };
function send() {
  const source = next; next = null;
  if (source && !off.value && source === main.value?.source) void desk.live({ button: 'volume', area: 'audio', action: { do: 'audio', source, volume: volume.value / 100 }, rest: 0, done: () => `${say.volume} ${volume.value}%` });
  follow(); // Not sent when there is another input since the finger came down.
}
function setVolume() { next = held ?? main.value?.source ?? null; held = null; if (!waits.value) send(); }
watch(() => [main.value?.source, percent.value], follow);
watch(off, () => { held = next = null; follow(); });
watch(waits, now => { if (!now) send(); });
</script>

<template>
  <section class="audio" :aria-label="say.title">
    <ListRegion area="audio" :label="say.title">
      <template #above><div class="card" :class="[main ? main.muted ? 'offScreen' : 'onScreen' : 'nothing', { enlarged: large }]">
        <ProgramThumb v-if="picture" v-model="large" />
        <div class="card-words"><em>{{ main ? main.muted ? say.muted : say.on : say.title }}</em><b dir="auto">{{ main?.name ?? say.none.title }}</b><span v-if="main">{{ say[main.status] }}</span></div>
        <LiveButton v-if="main" class="card-btn" group="audio:muted" button="mute" :aim="`${main.source} ${main.muted}`" :off="off" :label="main.muted ? say.unmuteName : say.muteName" @go="mute(main.source, !main.muted)">{{ main.muted ? say.unmute : say.mute }}</LiveButton>
      </div></template>
      <div v-if="main" class="mixer">
        <p class="mixer-row"><label for="remote-volume">{{ say.volume }}</label><output for="remote-volume">{{ volume }}%</output></p>
        <div class="fader"><component :is="main.muted ? VolumeX : Volume2" :size="20" aria-hidden="true" />
          <input id="remote-volume" v-model.number="volume" type="range" min="0" max="100" step="1" :style="{ '--at': `${volume}%` }" :aria-valuetext="`${volume}%`" :disabled="off" @pointerdown="held = stray() ? '' : main.source" @pointercancel="held = null; follow()" @change="setVolume" /></div>
        <template v-if="client.path !== 'internet'"><p class="mixer-row"><span>{{ say.level }}</span></p><div class="level" role="meter" :aria-label="say.level" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(client.level * 100)"><i :style="{ transform: `scaleX(${Math.max(0, Math.min(1, client.level))})` }" /></div></template>
        <p v-if="main.masterMuted" class="mixer-note">{{ say.all }}</p>
      </div>
      <p v-else class="list-empty">{{ say.none.text }}</p>
    </ListRegion>
  </section>
</template>
