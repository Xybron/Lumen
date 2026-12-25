<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next';
import type { Channel } from '../state/channel';
import { useLayer } from '../state/layer';
import type { LyricsLists } from '../state/lyrics';
import { words } from '../words';
import SearchField from './SearchField.vue';

const props = defineProps<{ content: Channel; lists: LyricsLists }>();
const { desk, state } = props.content;
useLayer(desk.layers, () => !!state.song, props.lists.back);
</script>

<template>
  <div class="head-row">
    <button v-if="state.song" type="button" class="btn song-back" :aria-label="`${words.back}. ${props.lists.title.value}`" @click="props.lists.back()"><ArrowLeft :size="20" aria-hidden="true" /><b dir="auto">{{ props.lists.title.value }}</b></button>
    <SearchField v-else v-model="state.text" :label="words.lyrics.find" @enter="content.enter" />
  </div>
</template>
