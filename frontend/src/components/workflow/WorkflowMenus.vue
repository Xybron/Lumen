<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { ArrowUpRight, Check, Hand, MonitorUp, Pencil, Play, Timer, Trash2, Zap } from 'lucide-vue-next';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { TIMES_MS, whensOf } from '@/lib/workflow-edit';
import { timeWords, whenWords } from '@/lib/workflow-words';
import { useWorkflowPage, type Question } from '@/composables/useWorkflowPage';
import type { WorkflowActions } from '@/composables/useWorkflowActions';
import WorkflowTimeDialog from './WorkflowTimeDialog.vue';

/** The menus beside a line, a card's screen, the start and a card. Only one is open at a time. */
const props = defineProps<{ actions: WorkflowActions }>();
const { question, draft, client, shows, starters, ending, start, rehearse } = useWorkflowPage();
/** It keeps what it is about while it closes. */
const asked = shallowRef<Question>();
watch(question, now => { if (now) asked.value = now; }, { flush: 'sync', immediate: true });
const line = computed(() => asked.value?.about === 'when' ? draft.value?.lines.find(({ id }) => id === asked.value!.id) : undefined);
const card = computed(() => asked.value?.about === 'screen' ? draft.value?.cards.find(({ id }) => id === asked.value!.id) : undefined);
const whens = computed(() => line.value && draft.value ? whensOf(draft.value, line.value, shows.video) : { end: false, now: false });
/** A time begins with its card, or when the card’s video has ended. */
const ends = computed(() => !!line.value && ending.value.has(line.value.from)), after = computed(() => ends.value ? 'After the video ends' : 'After a time');
const label = computed(() => ({ when: 'When it moves on', screen: 'Show on', starter: 'What starts it', from: 'From here' })[asked.value?.about ?? 'when']);
const timers = computed(() => starters.all.value.filter(({ ends }) => ends)), chosen = computed(() => starters.of(draft.value?.id ?? ''));
const other = (id: string | null) => id && id !== draft.value?.id ? client.workflows.value.find(workflow => workflow.id === id)?.name : undefined;
const running = computed(() => !!client.run.value && client.run.value.state !== 'done');

const typing = ref(''), typed = computed(() => { const when = draft.value?.lines.find(({ id }) => id === typing.value)?.when; return typeof when === 'number' ? when : 10_000; });
async function onlyButton() { for (const timer of chosen.value) await starters.set(timer.id, null); }
/** What was asked about has the keyboard again, unless something else was opened. */
function back(event: Event) { event.preventDefault(); if (!typing.value && asked.value?.anchor.isConnected) asked.value.anchor.focus({ preventScroll: true }); }
const pick = (ms: number) => { props.actions.setWhen(line.value!.id, ms); };
</script>

<template>
  <DropdownMenu :open="!!question" @update:open="is => { if (!is) question = null; }">
    <DropdownMenuContent v-if="asked" :key="`${asked.about} ${asked.id}`" :reference="asked.anchor" :side-offset="7" class="workflow-menu w-64" :aria-label="label" @close-auto-focus="back">
      <template v-if="line">
        <DropdownMenuItem v-if="whens.end" @select="actions.setWhen(line.id, 'end')"><Play />When the video ends<Check v-if="line.when === 'end'" class="workflow-tick" /></DropdownMenuItem>
        <DropdownMenuLabel class="workflow-menu-times-label"><Timer />{{ after }}</DropdownMenuLabel>
        <div class="workflow-menu-times">
          <DropdownMenuItem v-for="ms in TIMES_MS" :key="ms" :class="{ chosen: line.when === ms }" :aria-label="whenWords(ms, ends)" @select="pick(ms)">{{ timeWords(ms) }}</DropdownMenuItem>
          <DropdownMenuItem :class="{ chosen: typeof line.when === 'number' && !(TIMES_MS as readonly number[]).includes(line.when) }" aria-label="Another time" @select="typing = line.id"><template v-if="typeof line.when === 'number' && !(TIMES_MS as readonly number[]).includes(line.when)">{{ timeWords(line.when) }}</template><Pencil v-else class="!size-3" /></DropdownMenuItem>
        </div>
        <DropdownMenuItem @select="actions.setWhen(line.id, 'next')"><Hand />When I press Next<Check v-if="line.when === 'next'" class="workflow-tick" /></DropdownMenuItem>
        <DropdownMenuItem v-if="whens.now" @select="actions.setWhen(line.id, 'now')"><Zap />At once<Check v-if="line.when === 'now'" class="workflow-tick" /></DropdownMenuItem>
        <DropdownMenuSeparator /><DropdownMenuItem @select="actions.removeLine(line.id)"><Trash2 />Remove line</DropdownMenuItem>
      </template>
      <template v-else-if="card?.kind === 'show'">
        <DropdownMenuLabel>Show on</DropdownMenuLabel>
        <DropdownMenuItem v-for="screen in shows.screens.value" :key="screen.id ?? ''" @select="actions.setScreen(card.id, screen.id)"><MonitorUp />{{ screen.name }}<Check v-if="card.outputId === screen.id" class="workflow-tick" /></DropdownMenuItem>
      </template>
      <template v-else-if="asked.about === 'starter'">
        <DropdownMenuLabel>What starts it</DropdownMenuLabel>
        <DropdownMenuItem v-for="timer in timers" :key="timer.id" role="menuitemcheckbox" :aria-checked="timer.workflowId === draft?.id && timer.on" @select="actions.toggleStarter(timer.id)"><Timer /><span class="workflow-menu-words">{{ timer.name }} ends<small v-if="other(timer.workflowId)">Starts {{ other(timer.workflowId) }} now</small></span><Check v-if="timer.workflowId === draft?.id && timer.on" class="workflow-tick" /></DropdownMenuItem>
        <DropdownMenuItem @select="onlyButton"><Play />Only the Start button<Check v-if="!chosen.length" class="workflow-tick" /></DropdownMenuItem>
        <p v-if="!timers.length" class="workflow-menu-note">A countdown can start it as well. Add one in Timers.</p>
      </template>
      <template v-else-if="asked.about === 'from'">
        <DropdownMenuItem :disabled="running" @select="rehearse(asked.id)"><Play />Rehearse from here</DropdownMenuItem>
        <DropdownMenuItem @select="start(asked.id)"><ArrowUpRight class="!text-[var(--status-live)]" />Start from here</DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
  <WorkflowTimeDialog :open="!!typing" :title="after" :value="typed" @update:open="is => { if (!is) typing = ''; }" @choose="ms => actions.setWhen(typing, ms)" />
</template>
