<script setup lang="ts">
import { computed } from 'vue';
import { useDesk } from '../state/desk';
import { hasPicture, isOld, pictureNote } from '../state/pictures';
import { words } from '../words';
import VideoSlot from './VideoSlot.vue';

/** Program, small. A tap makes it as wide as the page and another tap small again. It lies over the page then. */
const large = defineModel<boolean>({ required: true });
const { client } = useDesk(), program = computed(() => client.sections.program), scene = computed(() => client.sections.scenes?.find(item => item.id === program.value?.sceneId));
const note = computed(() => pictureNote(client, 'program') ?? (program.value?.name ? null : { text: words.scenes.empty, small: words.scenes.empty }));
</script>

<template>
  <div class="thumb" :class="{ large, bare: !hasPicture(client) || !program?.name }">
    <button type="button" class="picture" :class="{ old: isOld(client, 'program') }" :style="scene ? { background: scene.backgroundGradient || scene.background } : undefined" :aria-label="large ? words.pictures.smaller : words.pictures.larger" :aria-expanded="large" @click="large = !large">
      <VideoSlot :video="client.pictures.program" />
      <span v-if="note" class="picture-note">{{ large ? note.text : note.small }}</span>
    </button>
  </div>
</template>
