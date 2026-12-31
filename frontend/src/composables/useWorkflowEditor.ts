import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useEventListener } from '@vueuse/core';
import { toast } from 'vue-sonner';
import type { Workflow } from '../../../shared/workflows';
import { WorkflowError, type useWorkflows } from '@/lib/workflow-client';
import { useConfirmation } from './useConfirmation';
import { useWorkspaceNavigationGuard } from './useWorkspaceDock';

const STEPS = 60, SAVE_AFTER_MS = 500, AGAIN_MS = 4000;
/** The one that was open last, for whoever comes back to the page. */
const last = ref('');

/** One open workflow: its changes, the way back, and saving by itself. */
export function useWorkflowEditor(client: ReturnType<typeof useWorkflows>) {
  const draft = ref<Workflow | null>(null), past = shallowRef<string[]>([]), future = shallowRef<string[]>([]);
  const failed = ref(''), saving = ref(false), changes = ref(0), sent = ref(0), unsaved = computed(() => changes.value !== sent.value);
  const { confirmAction } = useConfirmation();
  let timer: ReturnType<typeof setTimeout> | undefined, busy: Promise<boolean> | null = null, joined = { key: '', at: 0 };

  const content = () => { const { name, cards, lines } = draft.value!; return JSON.stringify({ name, cards, lines }); };
  function load(workflow: Workflow | undefined, before: string[] = []) {
    draft.value = workflow ? structuredClone(workflow) : null;
    past.value = before; future.value = []; joined.key = ''; sent.value = changes.value; failed.value = '';
    last.value = workflow?.id ?? '';
  }
  async function open(id: string) {
    if (id === draft.value?.id) return true;
    if (!await flush()) return false;
    load(client.workflows.value.find(workflow => workflow.id === id));
    return !!draft.value;
  }

  function touch() { changes.value++; clearTimeout(timer); timer = setTimeout(() => { void flush(); }, SAVE_AFTER_MS); }
  /** One step for Undo. Changes with the same `together` are one, when they come soon after each other. */
  function edit(change: (flow: Workflow) => void, together = '', within = 1000) {
    if (!draft.value) return;
    const now = performance.now();
    if (!together || together !== joined.key || now - joined.at > within) past.value = [...past.value.slice(1 - STEPS), content()];
    joined = { key: together, at: now }; future.value = [];
    change(draft.value); touch();
  }
  function step(from: typeof past, to: typeof past) {
    const back = from.value.at(-1);
    if (!back || !draft.value) return;
    to.value = [...to.value, content()]; from.value = from.value.slice(0, -1); joined.key = '';
    Object.assign(draft.value, JSON.parse(back)); touch();
  }

  /** Saves what isn't saved yet. False when that did not work. */
  function flush(): Promise<boolean> {
    clearTimeout(timer);
    return busy ??= (async () => {
      try {
        while (draft.value && unsaved.value) {
          const at = changes.value; saving.value = true;
          const { rev } = await client.save(JSON.parse(JSON.stringify(draft.value)));
          draft.value.rev = rev; sent.value = at;
        }
        failed.value = ''; return true;
      } catch (error) { return await solve(error as Error); }
      // Not in a `finally` up there: with nothing to save that comes before `busy` is set, and nothing would be saved from then on.
    })().finally(() => { saving.value = false; busy = null; });
  }
  async function solve(error: Error) {
    const status = error instanceof WorkflowError ? error.status : 0, name = draft.value!.name;
    if (status === 404) { toast.info(`“${name}” was deleted on another device`); await client.refresh(); load(undefined); return true; }
    if (status === 409) {
      await client.refresh();
      const theirs = client.workflows.value.find(({ id }) => id === draft.value?.id);
      if (theirs && theirs.rev !== draft.value!.rev) {
        load(theirs, [content()]);
        toast.info(`“${name}” was changed on another device`, { description: 'You see that version now. Undo brings yours back.', duration: 10_000 });
        return true;
      }
    }
    failed.value = error.message; timer = setTimeout(() => { void flush(); }, AGAIN_MS);
    return false;
  }

  watch(client.workflows, list => {
    if (!draft.value) return;
    const theirs = list.find(({ id }) => id === draft.value!.id);
    if (!theirs) { if (client.loaded.value && !busy) load(undefined); }
    else if (theirs.rev > draft.value.rev && !unsaved.value && !busy) load(theirs);
  });
  useWorkspaceNavigationGuard(async () => await flush() || confirmAction({ title: 'Leave without saving?', description: `The last changes to “${draft.value?.name}” could not be saved. ${failed.value}`, confirmLabel: 'Leave', tone: 'danger' }));
  // Closing the window doesn't wait for an answer.
  useEventListener(window, 'pagehide', () => { if (draft.value && unsaved.value) void client.save(JSON.parse(JSON.stringify(draft.value)), true).catch(() => {}); });
  onBeforeUnmount(() => { if (unsaved.value) void flush(); else clearTimeout(timer); });

  return { draft, last, open, edit, flush, failed, saving, unsaved, undo: () => step(past, future), redo: () => step(future, past),
    canUndo: computed(() => past.value.length > 0), canRedo: computed(() => future.value.length > 0) };
}
export type WorkflowEditor = ReturnType<typeof useWorkflowEditor>;
