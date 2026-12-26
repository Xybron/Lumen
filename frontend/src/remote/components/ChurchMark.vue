<script setup lang="ts">
import type { RemoteLogo } from '../../../../shared/remote-control.js';

/** The church's own logo, beside its name. */
defineProps<{ logo: RemoteLogo }>();
</script>

<template>
  <span class="church-mark" :style="logo.tile ? { background: logo.tile } : undefined" aria-hidden="true"><img :src="logo.image" alt="" /></span>
</template>
