<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { initialsOf } from '@/lib/identity/initials';

/** The church's logo, or its initials until there is one. */
const props = withDefaults(defineProps<{ name: string; logo?: string | null; tile?: string | null; size?: number }>(), { logo: null, tile: null, size: 42 });
const failed = ref(false);
watch(() => props.logo, () => { failed.value = false; });
const shown = computed(() => !!props.logo && !failed.value);
</script>

<template>
  <span class="workspace-mark" :data-logo="shown || undefined" :style="{ '--mark-size': `${size}px`, ...(shown && tile ? { '--mark-tile': tile } : {}) }" aria-hidden="true">
    <img v-if="shown" :src="logo!" alt="" decoding="async" @error="failed = true" />
    <template v-else>{{ initialsOf(name) }}</template>
  </span>
</template>

<style scoped>
.workspace-mark { --mark-tile: linear-gradient(145deg, var(--surface-3), var(--surface-1)); display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; flex: none; width: var(--mark-size); height: var(--mark-size); overflow: hidden; border: 1px solid var(--border-glow); border-radius: calc(var(--mark-size) * .3); background: var(--mark-tile); color: var(--text-primary); font-size: calc(var(--mark-size) * .31); font-weight: 500; line-height: 1; letter-spacing: .02em; box-shadow: 0 1px 2px #0002; user-select: none; }
.workspace-mark img { display: block; width: 82%; height: 82%; object-fit: contain; }
</style>
