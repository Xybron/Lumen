<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { ChevronDown, Search } from 'lucide-vue-next';
import type { Channel } from '../state/channel';
import { useLayer } from '../state/layer';
import type { SlideLists } from '../state/slides';
import { words } from '../words';
import ChoiceSheet from './ChoiceSheet.vue';
import SearchField from './SearchField.vue';

const props = defineProps<{ content: Channel; lists: SlideLists }>();
const { desk, channel, state } = props.content, say = words.slides, choosing = ref(false), field = ref<InstanceType<typeof SearchField>>();
function done() { state.finding = false; state.text = ''; }
useLayer(desk.layers, () => state.finding, done);
function find() { state.finding = true; void nextTick(() => field.value?.focus()); }
</script>

<template>
  <div class="head-row">
    <template v-if="state.finding"><SearchField ref="field" v-model="state.text" :label="say.find" @enter="content.enter" /><button type="button" class="btn quiet" @click="done">{{ words.close }}</button></template>
    <template v-else-if="props.lists.groups.value.length || props.lists.busy.value">
      <button type="button" class="btn picker wide" :disabled="!props.lists.groups.value.length" aria-haspopup="dialog" @click="choosing = true"><span dir="auto">{{ props.lists.title.value || words.loading }}</span><ChevronDown :size="18" aria-hidden="true" /></button>
      <button type="button" class="icon-btn boxed" :aria-label="say.find" @click="find"><Search :size="20" /></button>
    </template>
  </div>
  <ChoiceSheet v-if="choosing" :title="say.choose[channel.area === 'notes' ? 'notes' : 'slides']" :items="props.lists.groups.value.map(group => ({ id: group.id, title: group.title, text: say.count(group.count), mark: group.id === channel.live?.place?.group ? content.mark.value : undefined }))" :chosen="props.lists.group.value" @choose="props.lists.show" @close="choosing = false" />
</template>
