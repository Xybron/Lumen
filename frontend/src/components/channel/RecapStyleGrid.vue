<script setup lang="ts">
import { Check } from 'lucide-vue-next';
import type { CreativeTheme } from '../../../../shared/recap.js';

defineProps<{ modelValue: CreativeTheme }>();
const emit = defineEmits<{ 'update:modelValue': [theme: CreativeTheme] }>();
// Every style works for the Social set, the image carousel and the study PDF.
const styles: { id: CreativeTheme; name: string; sample: string }[] = [
  { id: 'verdant', name: 'Verdant', sample: 'Grow in faith.' },
  { id: 'aurora', name: 'Aurora', sample: 'Carry the light.' },
  { id: 'ember', name: 'Ember', sample: 'Live with purpose.' },
  { id: 'editorial', name: 'Editorial', sample: 'Words to live by.' },
  { id: 'pinboard', name: 'Pinboard', sample: 'Pin it up.' },
  { id: 'headline', name: 'Headline', sample: 'Say it loud.' },
  { id: 'glow', name: 'Glow', sample: 'Shine bright.' },
  { id: 'riso', name: 'Riso Print', sample: 'Print it bold.' },
  { id: 'notebook', name: 'Notebook', sample: 'Take notes.' },
  { id: 'luxe', name: 'Luxe', sample: 'Timeless truth.' },
];
</script>

<template>
  <div class="recap-themes">
    <button v-for="style in styles" :key="style.id" type="button" :aria-label="style.name" :aria-pressed="modelValue === style.id" @click="emit('update:modelValue', style.id)">
      <span :data-theme="style.id"><small>SERMON NOTES</small><em>{{ style.sample }}</em></span>
      <strong>{{ style.name }}<Check :size="14" class="recap-style-check" :class="{ 'is-selected': modelValue === style.id }" aria-hidden="true" /></strong>
    </button>
  </div>
</template>
