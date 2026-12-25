<script setup lang="ts">
import { ref } from 'vue';
import { Check, Copy } from 'lucide-vue-next';
import { copyLink } from '../state/browser';
import { words } from '../words';

const copied = ref(false);
async function copy() { copied.value = await copyLink(); if (copied.value) setTimeout(() => { copied.value = false; }, 2500); }
</script>

<template>
  <button type="button" class="btn" @click="copy"><component :is="copied ? Check : Copy" :size="16" aria-hidden="true" /><span aria-live="polite">{{ copied ? words.copied : words.copyLink }}</span></button>
</template>
