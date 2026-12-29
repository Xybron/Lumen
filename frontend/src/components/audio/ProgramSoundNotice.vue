<script setup lang="ts">
import { Notice } from '@/components/ui/notice';
import type { ProgramSound } from '@/composables/useProgramSound';

/** A reminder beside a Start button. It never stops the operator. */
defineProps<{ sound: ProgramSound; disabled?: boolean }>();
</script>

<template>
  <Notice v-if="sound.problem" tone="warning" data-testid="program-sound-problem" :message="sound.problem" />
  <Notice v-else-if="sound.better" tone="warning" data-testid="program-sound-better" :message="`${sound.better} is connected but not used.`">
    <template #actions><button type="button" :disabled="disabled || sound.switching" @click="sound.useBetter">Use it</button></template>
  </Notice>
</template>
