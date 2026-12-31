<script setup lang="ts">
import { computed } from 'vue';
import { Hand, Play, Timer, Zap } from 'lucide-vue-next';
import { whenWords } from '@/lib/workflow-words';
import type { Way } from '@/lib/workflow-geometry';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowLine } from '../../../../shared/workflows';

/** What a line waits for. “At once” is only a dot until someone points at it. */
const props = defineProps<{ line: WorkflowLine; way: Way }>();
const { run, locked, question, ask, ending } = useWorkflowPage();
const icon = computed(() => props.line.when === 'now' ? Zap : props.line.when === 'end' ? Play : props.line.when === 'next' ? Hand : Timer);
const waiting = computed(() => run.value?.state !== 'done' && !!run.value?.path.waits.some(wait => wait.line === props.line.id));
</script>

<template>
  <button type="button" class="workflow-when" :data-when="line.id" :style="{ left: `${way.x}px`, top: `${way.y}px` }" :title="locked ? undefined : 'Choose when'" :aria-disabled="locked"
    :class="{ 'is-now': line.when === 'now', 'is-picked': question?.about === 'when' && question.id === line.id, 'is-live': waiting }"
    @click="ask('when', line.id, $event.currentTarget as HTMLElement)"><component :is="icon" :size="13" aria-hidden="true" /><span>{{ whenWords(line.when, ending.has(line.from)) }}</span></button>
</template>
