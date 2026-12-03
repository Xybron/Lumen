<script setup lang="ts">
import FacetMark from './FacetMark.vue';
</script>
<template>
  <span class="lumen-credit" aria-label="Created with Lumen"><span class="lumen-credit-prefix">Created with</span><FacetMark /><span class="lumen-credit-wordmark">lumen</span></span>
</template>
<style scoped>
.lumen-credit{display:inline-flex;align-items:center;gap:.4em;white-space:nowrap;font-style:normal;line-height:1.2;color:inherit}
.lumen-credit-prefix{font-size:.8em;opacity:.8;margin-right:.2em}
.lumen-credit .facet-mark{width:1.1em;height:1.1em}
.lumen-credit-wordmark{font-family:Inter,Arial,sans-serif;font-size:1.35em;font-weight:600;letter-spacing:-.07em}
</style>
