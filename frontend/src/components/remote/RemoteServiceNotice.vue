<script setup lang="ts">
import { Notice } from '@/components/ui/notice';
import { useServiceIssue } from './useServiceIssue';

const emit = defineEmits<{ local: [] }>();
const { words, action, act } = useServiceIssue(() => emit('local'));
</script>

<template>
  <Notice v-if="words" tone="warning" :title="words.title" :message="words.message"><template v-if="action" #actions><button type="button" @click="act">{{ action.label }}</button></template></Notice>
</template>
