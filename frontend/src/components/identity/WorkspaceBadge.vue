<script setup lang="ts">
import { computed } from 'vue';
import WorkspaceMark from './WorkspaceMark.vue';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';

/** Whose station this is, for the screens where people sign in. A station without a church yet shows nothing. */
const props = defineProps<{ name?: string; location?: string }>();
const store = useWorkspaceBrandStore();
store.start();
const name = computed(() => props.name || store.brand.name), location = computed(() => props.location ?? store.brand.location);
const shown = computed(() => !!(name.value || store.brand.logo));
</script>

<template>
  <div v-if="shown" class="workspace-badge">
    <WorkspaceMark :name="name" :logo="store.brand.logo" :tile="store.brand.tile" :size="52" />
    <div v-if="name"><strong>{{ name }}</strong><span v-if="location">{{ location }}</span></div>
  </div>
</template>

<style scoped>
.workspace-badge { display: flex; align-items: center; gap: 14px; min-width: 0; }
.workspace-badge > div { min-width: 0; }
.workspace-badge strong { display: block; color: var(--text-primary); font-size: 15px; font-weight: 550; line-height: 1.4; letter-spacing: -.2px; overflow-wrap: anywhere; }
.workspace-badge span:not(.workspace-mark) { display: block; margin-top: 2px; color: var(--text-muted); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
</style>
