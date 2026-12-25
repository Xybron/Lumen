<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Channel } from '../state/channel';
import { cueOf } from '../state/cues';
import { useLayer } from '../state/layer';
import { REST_SEND } from '../state/locks';
import { words } from '../words';
import LiveButton from './LiveButton.vue';
import ProgramThumb from './ProgramThumb.vue';

/** What people see of this channel now, always at the top. Hide is one tap, and so is Show. */
const props = defineProps<{ content: Channel; picture: boolean }>();
const emit = defineEmits<{ find: [] }>();
const { desk, channel, live, group, off, hide, put } = props.content, say = words.content, large = ref(false);
useLayer(desk.layers, () => large.value, () => { large.value = false; });
const mode = computed(() => !live.value ? 'nothing' as const : channel.value.hidden ? 'hidden' as const : channel.value.onProgram ? 'onScreen' as const : 'offScreen' as const);
const title = computed(() => !live.value ? '' : live.value.selection?.kind === 'lyrics' ? live.value.title : cueOf(live.value)?.name ?? live.value.title);
const detail = computed(() => {
  const now = live.value;
  if (!now) return '';
  if (mode.value === 'hidden') return say.showsAgain;
  if (mode.value === 'offScreen') return say.shows(desk.client.sections.program?.name ?? '');
  if (now.place && now.place.of > 1) return say.place(now.place.title, now.place.at, now.place.of);
  return (now.selection?.kind === 'lyrics' && now.reference ? `${now.reference} · ` : '') + now.text.replace(/\s+/g, ' ');
});
const canPut = computed(() => mode.value === 'offScreen' && channel.value.hasScene && desk.areas.value.includes('scenes'));
// While someone else has Scenes it can still be pressed: the answer says who it is, with a way to take over. A dimmed button says nothing, unless the page does.
const putOff = computed(() => off.value || desk.client.sections.engine?.state !== 'on' || desk.panes.value.includes('scenes') && !!desk.holder('scenes'));
// One place for three buttons. When someone else changes which one it is, a thumb on its way there meant the one before.
watch(() => canPut.value ? 'put' : channel.value.hidden, now => desk.locks.rest(now === 'put' ? 'scenes' : group, REST_SEND));
</script>

<template>
  <div class="card" :class="[mode, { enlarged: large }]">
    <ProgramThumb v-if="picture" v-model="large" />
    <button type="button" class="card-words" :disabled="!live || live.speech" :aria-label="live ? `${say[mode]}. ${title}. ${say.find(title)}` : say.nothing" @click="emit('find')">
      <em>{{ say[mode] }}</em><b v-if="title" dir="auto">{{ title }}</b><span v-if="detail" dir="auto">{{ detail }}</span>
    </button>
    <LiveButton v-if="canPut" class="card-btn" group="scenes" button="put" :aim="desk.client.sections.program?.run ?? ''" :off="putOff" :label="say.putName(channel.name)" @go="put">{{ say.put }}</LiveButton>
    <LiveButton v-else-if="live" class="card-btn" :group="group" button="hide" :aim="String(channel.hidden)" :off="off" :label="channel.hidden ? say.showName(channel.name) : say.hideName(channel.name)" @go="hide(!channel.hidden)">{{ channel.hidden ? say.show : say.hide }}</LiveButton>
  </div>
</template>
