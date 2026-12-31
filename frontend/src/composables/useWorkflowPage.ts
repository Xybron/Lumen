import { computed, inject, nextTick, provide, ref, shallowRef, watch, type InjectionKey } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { timesFromEnd } from '../../../shared/workflow-run.js';
import { canStart, cardOf, clashes, looseCards } from '../../../shared/workflows.js';
import type { WorkflowCard, WorkflowFlow, WorkflowShows } from '../../../shared/workflows';
import { useWorkflows } from '@/lib/workflow-client';
import { sharedSlides } from '@/lib/workflow-edit';
import { useWorkflowEditor } from './useWorkflowEditor';
import { useWorkflowRehearsal } from './useWorkflowRehearsal';
import { useWorkflowShows } from './useWorkflowShows';
import { useWorkflowStarters } from './useWorkflowStarters';
import { useWorkflowView } from './useWorkflowView';

/** A menu beside something on the canvas: when a line is taken, where a card is shown, what starts it, or what to do from a card. */
export interface Question { about: 'when' | 'screen' | 'starter' | 'from'; id: string; anchor: HTMLElement }
/** The window with the pictures. `value`: what is chosen now. */
export interface Choice { description: string; value?: WorkflowShows; follow: boolean; act: (shows: WorkflowShows) => void }

function createWorkflowPage() {
  const route = useRoute(), router = useRouter();
  const client = useWorkflows(), shows = useWorkflowShows(), starters = useWorkflowStarters();
  const editor = useWorkflowEditor(client), rehearsal = useWorkflowRehearsal(shows), { draft } = editor;

  /** The open workflow as it runs, for real or in a rehearsal. A run goes on with the cards it began with, so nothing can be changed then. */
  const live = computed(() => { const run = client.run.value; return run && run.workflowId === draft.value?.id ? run : null; });
  const run = computed(() => live.value ?? rehearsal.run.value), now = computed(() => live.value ? client.now.value : rehearsal.now.value);
  const locked = computed(() => !!run.value && run.value.state !== 'done');
  const flow = computed<WorkflowFlow | null>(() => locked.value ? run.value!.flow : draft.value);
  const view = useWorkflowView(() => flow.value);

  const picked = ref(''), question = shallowRef<Question | null>(null), choice = shallowRef<Choice | null>(null), spoken = ref('');
  const chosen = computed(() => locked.value ? undefined : draft.value?.cards.find(({ id }) => id === picked.value));
  function pick(id: string) { picked.value = id; }
  /** Nothing is asked about a workflow that is running. */
  function ask(about: Question['about'], id: string, anchor: HTMLElement) { if (!locked.value) question.value = { about, id, anchor }; }

  /** The cards with a video that ends. The times on their lines begin there. */
  const ending = computed(() => new Set(flow.value?.cards.filter(card => card.kind === 'show' && timesFromEnd(flow.value!, card.id, shows.ends(card.shows))).map(({ id }) => id)));

  const nameOf = (card: WorkflowCard) => card.kind === 'start' ? 'Start' : card.kind === 'music' ? 'Music fades out' : shows.shown(card.shows).name;
  const names = () => Object.fromEntries(draft.value!.cards.map(card => [card.id, nameOf(card)]));

  /** What to know about a card before the service. `loose`: only that nothing leads to it, which is no mistake. */
  const remarks = computed(() => {
    const found = new Map<string, { words: string; loose?: boolean }>();
    if (!draft.value) return found;
    for (const id of looseCards(draft.value)) found.set(id, { words: 'Nothing leads here yet.', loose: true });
    for (const id of sharedSlides(draft.value)) found.set(id, { words: 'Another screen shows a different slide of this presentation. Both will show the last one.' });
    for (const id of clashes(draft.value)) found.set(id, { words: 'Another card changes this screen at the same moment. The last one wins.' });
    for (const card of draft.value.cards) { const words = shows.problem(card); if (words) found.set(card.id, { words }); }
    return found;
  });

  const starting = ref(false), startable = computed(() => !!draft.value && canStart(draft.value));
  async function start(card?: string) {
    if (starting.value || !draft.value) return;
    starting.value = true;
    try {
      if (!await editor.flush()) throw new Error('The last changes could not be saved, so it didn’t start.');
      await client.start(draft.value.id, card);
    } catch (error) { toast.error((error as Error).message); }
    finally { starting.value = false; }
  }
  function rehearse(card?: string) {
    if (!draft.value || client.run.value && client.run.value.state !== 'done') return;
    picked.value = ''; rehearsal.start(draft.value, names(), card);
  }

  // A real run ends a rehearsal, and so does another workflow.
  watch(() => client.run.value?.id, id => { if (id) rehearsal.stop(); });
  watch(() => draft.value?.id, async () => {
    rehearsal.stop(); picked.value = ''; question.value = null; choice.value = null;
    await nextTick(); view.readable(false);
  }, { immediate: true });
  watch(locked, async is => {
    if (is) { picked.value = ''; question.value = null; choice.value = null; }
    // The screens come or go beside it.
    const moved = view.moved.value;
    await nextTick(); if (!moved) view.readable();
  });
  // What people see now stays in view, until someone looks around.
  watch(() => run.value?.path.on.program, id => { const card = id && flow.value && cardOf(flow.value, id); if (card && !view.moved.value) void nextTick(() => view.reveal(card)); });

  /** The one that was asked for, or that is running, or that was open last. */
  watch([client.workflows, () => route.query.open, () => draft.value?.id], async ([list, wanted, open]) => {
    const there = (id: unknown) => list.some(workflow => workflow.id === id);
    if (wanted !== undefined) {
      if (!client.loaded.value) return;
      if (there(wanted)) await editor.open(String(wanted)); else toast.info('That workflow was deleted');
      void router.replace({ query: {} });
    } else if (!open && list.length) await editor.open([client.run.value?.workflowId, editor.last.value, list[0]!.id].find(there)!);
  }, { immediate: true });

  return { client, shows, starters, editor, rehearsal, draft, live, run, now, locked, flow, view, picked, chosen, pick, question, ask, choice, spoken,
    ending, nameOf, remarks, starting, startable, start, rehearse };
}
export type WorkflowPage = ReturnType<typeof createWorkflowPage>;
const key: InjectionKey<WorkflowPage> = Symbol('workflow page');
export function provideWorkflowPage() { const page = createWorkflowPage(); provide(key, page); return page; }
export const useWorkflowPage = () => inject(key)!;
