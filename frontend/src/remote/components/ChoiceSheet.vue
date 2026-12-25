<script setup lang="ts">
import { Check } from 'lucide-vue-next';
import { words } from '../words';
import BottomSheet from './BottomSheet.vue';

/** One out of a list: a translation, a note, a channel. Choosing closes the sheet and sends nothing. */
defineProps<{ title: string; text?: string; items: { id: string; title: string; text?: string; mark?: string }[]; chosen: string | null; busy?: boolean; problem?: string }>();
const emit = defineEmits<{ choose: [id: string]; close: [] }>();
</script>

<template>
  <BottomSheet :title="title" :text="text" @close="emit('close')">
    <p v-if="problem || busy && !items.length" class="list-empty">{{ problem || words.loading }}</p>
    <ul class="choices">
      <li v-for="item in items" :key="item.id"><button type="button" :aria-pressed="item.id === chosen" @click="emit('choose', item.id); emit('close')">
        <span class="open-words"><b dir="auto">{{ item.title }}</b><span v-if="item.text">{{ item.text }}</span></span><em v-if="item.mark" :class="{ unseen: item.mark !== words.content.live }">{{ item.mark }}</em><Check v-if="item.id === chosen" :size="18" aria-hidden="true" />
      </button></li>
    </ul>
  </BottomSheet>
</template>
