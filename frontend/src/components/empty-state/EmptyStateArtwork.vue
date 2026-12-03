<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import EmptyStateIcon from './EmptyStateIcon.vue';

// Primary workspace introductions, plus the permanent Notes transcript pane.
// Other supporting panels use icons or text so the workspace has one focal point.
type MainSubject = 'media' | 'notes' | 'transcript' | 'presentation' | 'scripture' | 'lyrics' | 'recordings' | 'clips' | 'team';
const props = withDefaults(defineProps<{ subject: MainSubject; size?: 'full' | 'compact' }>(), { size: 'full' });
const source = computed(() => `/images/empty-states/${props.subject === 'clips' ? 'recordings' : props.subject}.webp`);
const imageFailed = ref(false);
watch(source, () => { imageFailed.value = false; });
</script>

<template>
  <figure class="lumen-empty-artwork" :class="`lumen-empty-artwork-${size}`" :data-empty-subject="subject" aria-hidden="true">
    <img v-if="!imageFailed" :src="source" alt="" width="540" height="360" decoding="async" draggable="false" @error="imageFailed = true" />
    <span v-else class="lumen-empty-fallback"><EmptyStateIcon :subject="subject === 'transcript' ? 'audio' : subject" :size="32" /></span>
  </figure>
</template>

<style scoped>
.lumen-empty-artwork { display:block; width:184px; max-width:100%; aspect-ratio:3 / 2; flex-shrink:0; margin:0 auto 4px; pointer-events:none; user-select:none; }
.lumen-empty-artwork-compact { width:160px; }
.lumen-empty-artwork img { display:block; width:100%; height:100%; object-fit:contain; }
.lumen-empty-fallback { display:grid; place-items:center; height:100%; }
@media(max-height:600px) { .lumen-empty-artwork { width:140px; } }
</style>
