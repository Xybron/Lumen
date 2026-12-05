<script setup lang="ts">
import { useAccessStore } from '@/stores/access';
import type { ProFeature } from '../../../../shared/distribution';
defineProps<{ feature: ProFeature }>();
const access = useAccessStore();
</script>
<template><span v-if="!access.allows(feature)" class="lumen-pro-badge" aria-label="Requires Lumen Pro">PRO</span></template>
<style>
.lumen-pro-badge{display:inline-flex;align-items:center;flex-shrink:0;padding:3px 5px;border:1px solid #c5a0ff45;border-radius:4px;background:#a06bf027;color:#c5a0ff;font-size:10px;font-weight:600;line-height:1;letter-spacing:.5px;white-space:nowrap}
</style>
