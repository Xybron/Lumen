<script setup lang="ts">
import { computed } from 'vue';
import { ImageOff, Play, Radio } from 'lucide-vue-next';
import SceneThumbnail from '@/components/studio/SceneThumbnail.vue';
import { clockWords } from '@/lib/workflow-words';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import { FOLLOW_PROGRAM } from '../../../../shared/timers.js';
import type { WorkflowShows } from '../../../../shared/workflows';

/** What a card shows, as a picture. A video says how long it is. */
const props = defineProps<{ shows: WorkflowShows }>();
const { shows: all } = useWorkflowPage();
const shown = computed(() => all.shown(props.shows)), follows = computed(() => props.shows.type === 'scene' && props.shows.sceneId === FOLLOW_PROGRAM);
const length = computed(() => all.video(props.shows) === 'own' ? all.videoMs(props.shows) ?? 0 : null);
</script>

<template>
  <span class="workflow-picture" aria-hidden="true">
    <SceneThumbnail v-if="shown.scene" :scene="shown.scene" :sources="shown.sources" :items="shown.items" />
    <Radio v-else-if="follows" :size="20" /><ImageOff v-else-if="shown.missing" :size="20" />
    <span v-if="follows" class="workflow-picture-follows">Program</span>
    <span v-if="length !== null" class="workflow-picture-film"><Play :size="8" fill="currentColor" />{{ length ? clockWords(length) : 'Video' }}</span>
    <slot />
  </span>
</template>
