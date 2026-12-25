<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { useAnswer } from '../state/answers';
import type { Channel } from '../state/channel';
import type { ScriptureLists } from '../state/scripture';
import { words } from '../words';
import ChoiceSheet from './ChoiceSheet.vue';
import SearchField from './SearchField.vue';
import SegmentedChoice from './SegmentedChoice.vue';

const props = defineProps<{ content: Channel; lists: ScriptureLists }>();
const { desk, state } = props.content, { client, answers } = desk, say = words.scripture, choosing = ref(false), opened = ref(0);
/** Asked before anyone wants it, and again each time: a translation may have been added on the computer. */
const versions = useAnswer<'versions'>(client, answers, () => ({ ask: 'versions' }), () => String(opened.value));
const list = computed({ get: () => props.lists.list.value, set: props.lists.show });
const lists = (['chapter', 'recent', 'pinned'] as const).map(id => ({ id, label: say.lists[id] }));
</script>

<template>
  <div class="head-row">
    <SearchField v-model="state.text" :label="say.find" @enter="content.enter" />
    <button type="button" class="btn picker" :aria-label="`${say.translation}: ${props.lists.version.value ?? ''}`" aria-haspopup="dialog" @click="opened++; choosing = true"><span>{{ props.lists.version.value }}</span><ChevronDown :size="16" aria-hidden="true" /></button>
  </div>
  <SegmentedChoice v-if="!state.text.trim()" v-model="list" class="head-lists" :label="say.show" :items="lists" />
  <ChoiceSheet v-if="choosing" :title="say.translation" :text="say.translationText" :items="(versions.value.value ?? []).map(item => ({ id: item.id, title: item.id, text: item.name === item.id ? undefined : item.name }))" :chosen="props.lists.version.value" :busy="versions.busy.value" :problem="versions.problem.value" @choose="props.lists.translate" @close="choosing = false" />
</template>
