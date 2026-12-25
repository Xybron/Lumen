<script setup lang="ts">
import { ref, watch } from 'vue';
import QRCode from 'qrcode';

const props = defineProps<{ url: string; label: string; size: number }>();
const image = ref('');
watch(() => props.url, async url => {
  image.value = '';
  // Drawn once at the bigger size, so it stays sharp and doesn't blink when it grows.
  const drawn = await QRCode.toDataURL(url, { width: 960, margin: 4, errorCorrectionLevel: 'M' });
  if (url === props.url) image.value = drawn;
}, { immediate: true });
</script>

<template>
  <span class="share-qr" :style="{ width: `${size}px` }"><img v-if="image" :src="image" :alt="label"></span>
</template>

<style scoped>
.share-qr { display: block; flex: none; max-width: 100%; aspect-ratio: 1; overflow: hidden; border-radius: 12px; background: #fff; }
.share-qr img { display: block; width: 100%; height: 100%; }
</style>
