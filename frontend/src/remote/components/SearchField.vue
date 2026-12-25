<script setup lang="ts">
import { ref } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { REMOTE_LIMITS } from '../../../../shared/remote-control.js';
import { words } from '../words';

defineProps<{ label: string }>();
const text = defineModel<string>({ required: true });
/** The keyboard's own Search key: takes the first one that was found. */
const emit = defineEmits<{ enter: [] }>();
const field = ref<HTMLInputElement>();
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <form class="search" role="search" @submit.prevent="field?.blur(); emit('enter')">
    <Search :size="18" aria-hidden="true" />
    <input ref="field" v-model="text" type="search" :placeholder="label" :aria-label="label" :maxlength="REMOTE_LIMITS.search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" />
    <button v-if="text" type="button" class="icon-btn" :aria-label="words.content.clear" @click="text = ''; field?.focus()"><X :size="18" /></button>
  </form>
</template>
