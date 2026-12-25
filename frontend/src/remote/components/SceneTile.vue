<script setup lang="ts">
import { ref } from 'vue';
import type { RemoteScene } from '../../../../shared/remote-control.js';
import { useDesk } from '../state/desk';
import { hasPicture, isOld } from '../state/pictures';
import { words } from '../words';
import TileCanvas from './TileCanvas.vue';

/** Without a picture the scene's number and name are on it, large, and not a second time below. */
defineProps<{ scene: RemoteScene; number: number; live: boolean; preview: boolean; taps: boolean; off: boolean; slow: boolean }>();
const { client } = useDesk(), painted = ref(false);
</script>

<template>
  <button type="button" class="tile" :class="{ live, preview, slow, bare: !painted || !hasPicture(client) }" :aria-pressed="preview" :aria-disabled="off || undefined" :aria-label="words.scenes.tile(scene.name, number, { live, preview, taps })">
    <span class="picture" :class="{ old: isOld(client, 'tiles') }" :style="{ background: scene.backgroundGradient || scene.background }">
      <span class="poster"><small>{{ number }}</small><b dir="auto">{{ scene.name }}</b></span>
      <TileCanvas :id="scene.id" v-model:painted="painted" />
      <span v-if="scene.editing" class="tag">{{ words.scenes.editing }}</span>
      <i v-if="slow" class="ring" />
    </span>
    <span class="tile-name"><small>{{ number }}</small><b dir="auto">{{ scene.name }}</b><em v-if="live" class="is-live">{{ words.scenes.live }}</em><em v-if="preview && !live" class="is-preview">{{ words.scenes.preview }}</em></span>
  </button>
</template>
