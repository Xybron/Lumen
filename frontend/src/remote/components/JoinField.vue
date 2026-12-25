<script setup lang="ts">
import { useId } from 'vue';

/** A labelled field on the pages before joining, with what is wrong with it below. */
defineProps<{ label: string; problem?: string }>();
const value = defineModel<string>({ required: true }), id = useId();
defineOptions({ inheritAttrs: false });
</script>

<template>
  <div class="field">
    <label :for="id">{{ label }}</label>
    <input :id="id" v-model="value" v-bind="$attrs" :aria-invalid="!!problem || undefined" :aria-describedby="problem ? `${id}-problem` : undefined" />
    <p v-if="problem" :id="`${id}-problem`" class="problem" role="alert">{{ problem }}</p>
  </div>
</template>
