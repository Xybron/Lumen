<script setup lang="ts">
import { computed } from 'vue';
import type { Channel } from '../state/channel';
import { words } from '../words';
import LiveButton from './LiveButton.vue';

/** Previous takes what is live back by one. Send live names what it sends, and is the next one after that. */
const props = defineProps<{ content: Channel }>();
const { desk, channel, live, lists, group, taps, off, coming, pick, onAir, send, previous } = props.content, say = words.content;
const name = computed(() => {
  const item = pick.value?.item, other = item?.kind === 'scripture' && item.versionId !== channel.value.versionId;
  return pick.value ? pick.value.name + (other ? ` · ${item.versionId}` : '') : lists.choose;
});
const what = computed(() => !onAir.value ? say.send : lists.next.value === null ? lists.end : channel.value.onProgram ? say.onScreen : say.sent);
</script>

<template>
  <div v-if="taps" class="actions taps-live">
    <b>{{ words.scenes.tapsLive }}</b>
    <button type="button" class="btn" @click="desk.taps.value = null">{{ words.scenes.stop }}</button>
  </div>
  <div v-else class="actions sends">
    <LiveButton :group="group" button="previous" :aim="live?.key ?? ''" :off="off || !live || channel.hidden || live.speech || lists.first()" :label="say.previousName" @go="previous">{{ say.previous }}</LiveButton>
    <LiveButton :group="group" button="send" main :class="{ coming: coming > 0 }" :aim="pick?.key ?? ''" :off="off || !pick || onAir || coming > 0" :label="onAir ? `${name}. ${what}` : pick ? say.sendName(name) : `${say.send}. ${name}`" @go="pick && send(pick)">{{ what }}<small dir="auto">{{ name }}</small></LiveButton>
  </div>
</template>
