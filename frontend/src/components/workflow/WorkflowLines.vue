<script setup lang="ts">
import { shallowRef, watch } from 'vue';
import { takenLines } from '@/lib/workflow-marks';
import type { Way } from '@/lib/workflow-geometry';
import { useWorkflowPage } from '@/composables/useWorkflowPage';
import type { WorkflowLine } from '../../../../shared/workflows';

/** The lines, and the light that goes along one when it is taken. */
defineProps<{ lines: { line: WorkflowLine; way: Way }[]; over: string; wire: string }>();
const { run, question } = useWorkflowPage();
const lights = shallowRef<{ key: string; line: string }[]>([]);
watch(run, (now, before) => {
  if (!now) { lights.value = []; return; }
  const taken = takenLines(before, now);
  if (taken.length) lights.value = taken.map(line => ({ key: `${now.id} ${now.step} ${line}`, line }));
});
</script>

<template>
  <svg class="workflow-lines" aria-hidden="true">
    <g v-for="{ line, way } in lines" :key="line.id">
      <path class="workflow-line-hit" :d="way.d" :data-line="line.id" />
      <path class="workflow-line" :d="way.d" :class="{ 'is-over': over === line.id, 'is-picked': question?.about === 'when' && question.id === line.id, 'is-used': run?.path.used.includes(line.id) }" />
      <template v-for="light in lights" :key="light.key"><circle v-if="light.line === line.id" class="workflow-light" r="6" :style="{ offsetPath: `path('${way.d}')` }" /></template>
    </g>
    <path v-if="wire" class="workflow-line is-new" :d="wire" />
  </svg>
</template>
