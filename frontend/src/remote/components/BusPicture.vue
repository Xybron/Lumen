<script setup lang="ts">
import { computed, ref } from 'vue';
import type { RemoteScene } from '../../../../shared/remote-control.js';
import { useDesk } from '../state/desk';
import { hasPicture, isOld, pictureNote } from '../state/pictures';
import { words } from '../words';
import TileCanvas from './TileCanvas.vue';
import VideoSlot from './VideoSlot.vue';

/** Preview is cut out of the picture with all scenes, Program is a video of its own. */
const props = defineProps<{ bus: 'preview' | 'program'; scene: RemoteScene | null; name: string }>();
const { client } = useDesk(), which = computed(() => props.bus === 'program' ? 'program' as const : 'tiles' as const), painted = ref(false);
const note = computed(() => {
  const why = pictureNote(client, which.value);
  if (props.bus === 'program') return why ?? (props.name ? null : { text: words.scenes.empty });
  if (!props.scene) return { text: words.scenes.choose };
  return why && why.text !== pictureNote(client, 'program')?.text ? why : null; // Program says it for both.
});
const bare = computed(() => !hasPicture(client) || (props.bus === 'program' ? !props.name : !painted.value));
</script>

<template>
  <div class="bus" :class="[bus, { bare }]">
    <p class="bus-name"><b>{{ words.scenes[bus] }}</b><span dir="auto">{{ name }}</span></p>
    <div class="picture" :class="{ old: isOld(client, which), empty: !name }" :style="scene ? { background: scene.backgroundGradient || scene.background } : undefined">
      <span v-if="scene && !note" class="poster"><b dir="auto">{{ name }}</b></span>
      <VideoSlot v-if="bus === 'program'" :video="client.pictures.program" />
      <TileCanvas v-else-if="scene" :id="scene.id" v-model:painted="painted" />
      <component :is="note && 'retry' in note ? 'button' : 'span'" v-if="note" class="picture-note" @click="'retry' in note && client.pictures.retry()">{{ note.text }}<u v-if="'retry' in note">{{ words.tryAgain }}</u></component>
    </div>
  </div>
</template>
