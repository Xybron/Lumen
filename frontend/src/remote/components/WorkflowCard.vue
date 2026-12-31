<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { Check, Hand, Pause } from 'lucide-vue-next';
import type { RemoteWorkflow } from '../../../../shared/remote-control.js';
import { useDesk } from '../state/desk';
import { REST_SEND } from '../state/locks';
import { words } from '../words';
import LiveButton from './LiveButton.vue';

/** The workflow that is running on the computer: what people see of it, what comes next, and Next. The rest is done there. */
const props = defineProps<{ flow: RemoteWorkflow }>();
const { client, off, live } = useDesk(), say = words.workflow;
const left = ref<number | null>(null), count = () => { const now = client.now(); left.value = props.flow.at === null || now === null ? null : Math.max(0, Math.ceil((props.flow.at - now) / 1000)); };
watch(() => props.flow, count, { immediate: true });
const timer = setInterval(count, 250); onScopeDispose(() => clearInterval(timer));
const text = computed(() => { const { state, next } = props.flow; return state === 'done' ? say.stays : state === 'paused' ? say.paused(next) : next.length ? say.nextTo(next) : ''; });
function next() {
  const { run, step, next: names } = props.flow;
  void live({ button: 'next', area: 'scenes', action: { do: 'workflow', run, step }, rest: REST_SEND, done: () => say.wentOn(names) });
}
</script>

<template>
  <div class="flow" role="group" :aria-label="say.on(flow.name)">
    <span class="flow-sign" :class="{ waits: flow.state === 'paused' }" aria-hidden="true">
      <template v-if="flow.state === 'running' && left !== null">{{ Math.floor(left / 60) }}:{{ String(left % 60).padStart(2, '0') }}</template>
      <component :is="flow.state === 'done' ? Check : flow.state === 'paused' ? Pause : Hand" v-else :size="20" />
    </span>
    <p class="flow-words"><b dir="auto">{{ flow.now }}</b><small>{{ text }}</small></p>
    <LiveButton v-if="flow.state !== 'done'" group="workflow" button="next" :aim="`${flow.run} ${flow.step}`" :off="off('scenes') || !flow.next.length" :label="flow.next.length ? say.nextTo(flow.next) : say.next" @go="next">{{ say.next }}</LiveButton>
  </div>
</template>
