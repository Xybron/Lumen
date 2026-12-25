<script setup lang="ts" generic="T extends string">
import { useId } from 'vue';
defineProps<{ label: string; value: T; options: readonly { value: T; label: string }[] }>();
const emit = defineEmits<{ choose: [value: T] }>();
const name = useId();
</script>

<template>
  <div class="share-choice" role="radiogroup" :aria-label="label">
    <label v-for="option in options" :key="option.value"><input type="radio" :name="name" :value="option.value" :checked="option.value === value" @change="emit('choose', option.value)"><span>{{ option.label }}</span></label>
  </div>
</template>
