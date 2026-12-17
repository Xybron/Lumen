<script setup lang="ts" generic="T extends string">
import type { IconChoice } from '@/lib/studio/text-choices';

/** A few mutually exclusive choices as one row of icon buttons. The chosen
 * button uses the app-wide pressed style; each icon names itself in a tooltip. */
defineProps<{ options: readonly IconChoice<T>[]; value: T; label: string }>();
defineEmits<{ choose: [value: T] }>();
</script>

<template>
  <div class="inspector-segmented is-icons" role="group" :aria-label="label">
    <button v-for="option in options" :key="option.value" type="button" :aria-label="option.label" :title="option.label" :aria-pressed="value === option.value" @click="$emit('choose', option.value)">
      <component :is="option.icon" :size="15" aria-hidden="true" />
    </button>
  </div>
</template>
