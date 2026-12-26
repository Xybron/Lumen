<script setup lang="ts">
import type { Component } from 'vue';
import WorkspaceMark from '@/components/identity/WorkspaceMark.vue';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';

/** The picture above a step: the church's own logo once there is one, otherwise the step's icon. */
defineProps<{ icon: Component }>();
const church = useWorkspaceBrandStore();
</script>

<template>
  <WorkspaceMark v-if="church.brand.logo" class="welcome-church" :name="church.name" :logo="church.brand.logo" :tile="church.brand.tile" :size="72" />
  <span v-else class="welcome-feature-icon"><component :is="icon" :size="28" aria-hidden="true" /></span>
</template>
