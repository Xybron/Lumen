<script setup lang="ts">
/** Soft light in a picture's own colours, behind the picture. The card around it hides what sticks out. */
defineProps<{ image: string }>();
</script>

<template><span class="identity-glow" :style="{ backgroundImage: `url(&quot;${image}&quot;)` }" aria-hidden="true" /></template>

<style scoped>
.identity-glow { position: absolute; z-index: -1; top: -190px; left: -200px; width: 700px; height: 600px; background-position: center; background-size: cover; filter: blur(56px) saturate(1.6); mask-image: radial-gradient(closest-side, #000 10%, transparent); opacity: .26; pointer-events: none; }
</style>
