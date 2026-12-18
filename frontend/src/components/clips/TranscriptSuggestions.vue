<script setup lang="ts">
import { BookOpen, Pause, Repeat2 } from 'lucide-vue-next';
/** A one-click improvement found in the speech, such as long pauses to remove or a verse to show. */
export interface Suggestion { id: string; title: string; detail: string; action: string; run: () => void; icon: 'verse' | 'pause' | 'stumble' }
defineProps<{ items: readonly Suggestion[]; disabled: boolean }>();
const ICONS = { verse: BookOpen, pause: Pause, stumble: Repeat2 };
</script>

<template>
  <section v-if="items.length" class="transcript-suggestions" aria-label="Suggestions">
    <h2>Suggestions</h2>
    <div v-for="item in items" :key="item.id" class="transcript-suggestion">
      <i :class="`is-${item.icon}`" aria-hidden="true"><component :is="ICONS[item.icon]" :size="15" /></i>
      <span><strong>{{ item.title }}</strong><small>{{ item.detail }}</small></span>
      <button type="button" class="clip-button" :class="{ 'clip-button-primary': item.icon === 'verse' }" :disabled="disabled" :aria-label="`${item.action} ${item.title}`" @click="item.run()">{{ item.action }}</button>
    </div>
  </section>
</template>
