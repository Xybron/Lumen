<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { X } from 'lucide-vue-next';
import type { Notice } from '../state/notices';
import { words } from '../words';

defineProps<{ text: string; action?: Notice['action']; close?: boolean; waiting?: boolean }>();
const emit = defineEmits<{ close: [] }>();
// It may arrive right under a finger that was going for something else.
const armed = ref(false);
let timer: ReturnType<typeof setTimeout>;
onMounted(() => { timer = setTimeout(() => { armed.value = true; }, 600); });
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="notice" :class="{ waiting }">
    <p>{{ text }}</p>
    <button v-if="action" type="button" class="btn small" @click="armed && action.run()">{{ action.label }}</button>
    <button v-if="close" type="button" class="icon-btn" :aria-label="words.close" @click="armed && emit('close')"><X :size="18" /></button>
  </div>
</template>
