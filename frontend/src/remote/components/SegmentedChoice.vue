<script setup lang="ts" generic="T extends string | number">
defineProps<{ label: string; items: { id: T; label: string }[] }>();
const chosen = defineModel<T>({ required: true });
</script>

<template>
  <div class="segments" role="group" :aria-label="label">
    <button v-for="item in items" :key="item.id" type="button" :aria-pressed="chosen === item.id" @click="chosen = item.id">{{ item.label }}</button>
  </div>
</template>
