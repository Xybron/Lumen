<script setup lang="ts">
import { Moon } from 'lucide-vue-next';
import { words } from '../words';

defineProps<{ gone: boolean }>();
</script>

<template>
  <button type="button" class="sleep" :class="{ gone }"><Moon :size="28" aria-hidden="true" /><b>{{ words.asleep.title }}</b><span>{{ words.asleep.text }}</span></button>
</template>
