<script setup lang="ts">
import type { Component } from 'vue';

/** One thing to know and at most one thing to do. */
defineProps<{ icon?: Component; title: string; text?: string; more?: string }>();
</script>

<template>
  <div class="state">
    <component :is="icon" v-if="icon" :size="28" aria-hidden="true" />
    <h2>{{ title }}</h2>
    <p v-if="text">{{ text }}</p>
    <p v-if="more">{{ more }}</p>
    <slot />
  </div>
</template>
