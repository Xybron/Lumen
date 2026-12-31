import { nextTick } from 'vue';
import { toast } from 'vue-sonner';
import { cardOf, PROGRAM, startOf, WORKFLOW_LIMITS } from '../../../shared/workflows.js';
import type { ShowCard, Workflow, WorkflowCard, WorkflowWhen } from '../../../shared/workflows';
import { FOLLOW_PROGRAM } from '../../../shared/timers.js';
import { shortId } from '@/lib/ids';
import { addAfter, canJoin, freeName, hasRoom, join, newWorkflow, removeCards, showInstead, showOn, usualScreen, usualWhen } from '@/lib/workflow-edit';
import { besideOthers, CARD_WIDTH, heightOf, tidy, type Point } from '@/lib/workflow-geometry';
import { timeWords } from '@/lib/workflow-words';
import { useConfirmation } from './useConfirmation';
import type { WorkflowPage } from './useWorkflowPage';

/** Everything people do to the workflows on this page. */
export function useWorkflowActions({ client, shows, starters, editor, rehearsal, draft, locked, view, picked, choice, spoken, ending, nameOf }: WorkflowPage) {
  const { confirmAction } = useConfirmation(), { edit } = editor;
  const cardNow = (id: string) => draft.value?.cards.find(card => card.id === id);

  /** Shows a new card: with everything else as long as nobody looked around, or else on its own. */
  async function lookAt(id: string) {
    picked.value = id; await nextTick();
    if (!view.moved.value) view.readable();
    const card = cardNow(id);
    if (card) { view.reveal(card); spoken.value = `${nameOf(card)} added.`; }
  }
  function full() { if (hasRoom(draft.value!)) return false; toast.info(`A workflow has room for ${WORKFLOW_LIMITS.cards} cards`); return true; }

  function moment(from: WorkflowCard, when: WorkflowWhen) {
    if (when === 'end') return `when ${nameOf(from)} ends`;
    if (typeof when === 'number') return `${timeWords(when)} after ${nameOf(from)}${ending.value.has(from.id) ? ' ends' : ''}`;
    const timer = from.kind === 'start' ? starters.of(draft.value!.id)[0] : undefined;
    return timer ? `when ${timer.name} ends` : from.kind === 'start' ? 'as soon as it starts' : 'at the same moment';
  }
  /** Asks what comes after this card, and puts it there: on another screen, if this one already changes at that moment. */
  function addNext(from: WorkflowCard, at?: Point) {
    if (locked.value || full()) return;
    const when = usualWhen(from, shows.video), outputId = usualScreen(draft.value!, from, when, shows.screens.value.map(({ id }) => id));
    choice.value = { description: `${shows.screenName(outputId)} shows it ${moment(from, when)}.`, follow: !!outputId, act: chosen => {
      const id = shortId('card'), before = cardNow(from.id);
      if (!before) return;
      edit(flow => { addAfter(flow, { card: id, line: shortId('line') }, cardOf(flow, from.id), { kind: 'show', shows: chosen, outputId }, when, at); });
      void lookAt(id);
    } };
  }
  /** From the toolbar: after the chosen card, or on its own. The first one always follows the start. */
  function addShow() {
    const flow = draft.value;
    if (!flow || locked.value || full()) return;
    const from = cardNow(picked.value) ?? (flow.cards.length === 1 ? flow.cards[0]! : undefined);
    if (from) { addNext(from); return; }
    choice.value = { description: 'Program shows it. Draw a line to it afterwards.', follow: false, act: chosen => {
      const id = shortId('card'), { x, y } = view.inside(view.middle());
      edit(flow => { flow.cards.push({ id, kind: 'show', shows: chosen, outputId: null, ...besideOthers(flow, { x: x - CARD_WIDTH / 2, y: y - heightOf({ kind: 'show' }) / 2 }) }); });
      void lookAt(id);
    } };
  }
  function addMusic() {
    if (!draft.value || locked.value || full()) return;
    const from = cardNow(picked.value) ?? startOf(draft.value), id = shortId('card');
    edit(flow => { addAfter(flow, { card: id, line: shortId('line') }, cardOf(flow, from.id), { kind: 'music' }, 'now'); });
    void lookAt(id);
  }
  function change(card: ShowCard) {
    const { id, outputId } = card;
    choice.value = { description: `${shows.screenName(outputId)} shows it.`, value: card.shows, follow: !!outputId, act: chosen => { edit(flow => { const card = cardOf(flow, id); if (card?.kind === 'show') showInstead(flow, card, chosen, shows.video); }); } };
  }
  function connect(from: string, to: string) {
    if (!draft.value || locked.value || !canJoin(draft.value, from, to)) return;
    edit(flow => { join(flow, shortId('line'), from, to, shows.video); });
  }
  function setWhen(id: string, when: WorkflowWhen) { edit(flow => { const line = flow.lines.find(line => line.id === id); if (line) line.when = when; }); }
  function removeLine(id: string) { edit(flow => { flow.lines = flow.lines.filter(line => line.id !== id); }); }
  function setScreen(id: string, outputId: string | null) {
    const card = cardNow(id);
    if (card?.kind !== 'show' || card.outputId === outputId) return;
    // Program has nothing to follow, so it needs a picture of its own.
    if (outputId === null && card.shows.type === 'scene' && card.shows.sceneId === FOLLOW_PROGRAM) {
      choice.value = { description: 'Program shows it.', follow: false, act: chosen => { edit(flow => { const card = cardOf(flow, id) as ShowCard | undefined; if (card) { showInstead(flow, card, chosen, shows.video); showOn(card, null); } }); } };
    } else edit(flow => { showOn(cardOf(flow, id) as ShowCard, outputId); });
  }
  function remove(id: string) {
    const card = cardNow(id);
    if (!card || card.kind === 'start' || locked.value) return;
    const name = nameOf(card);
    edit(flow => { removeCards(flow, [id]); }); picked.value = ''; spoken.value = `${name} removed.`;
  }
  /** One step for Undo as long as it goes on. */
  function moveCard(id: string, to: Point, together: string, within?: number) { edit(flow => { Object.assign(cardOf(flow, id)!, to); }, together, within); }
  function tidyUp() {
    if (!draft.value || locked.value) return;
    const places = tidy(draft.value, [PROGRAM, ...shows.screens.value.flatMap(({ id }) => id ?? [])]);
    edit(flow => { for (const card of flow.cards) Object.assign(card, places.get(card.id)); });
    picked.value = ''; void nextTick(() => view.fit());
  }

  const say = (error: unknown) => { toast.error((error as Error).message); };
  const namesNow = () => client.workflows.value.map(({ name }) => name);
  async function create() {
    try { const { id } = await client.create(newWorkflow(freeName(namesNow(), 'New workflow'))); await editor.open(id); return id; }
    catch (error) { say(error); return ''; }
  }
  async function duplicate({ id }: Workflow) {
    if (!await editor.flush()) return;
    const { name, cards, lines } = client.workflows.value.find(workflow => workflow.id === id)!;
    try { await editor.open((await client.create({ name: freeName(namesNow(), `${name.slice(0, WORKFLOW_LIMITS.name - 10)} copy`), cards, lines })).id); } catch (error) { say(error); }
  }
  /** The open one keeps its own steps back, so its name is one of them. */
  async function rename(workflow: Workflow, name: string) {
    if (workflow.id === draft.value?.id) { edit(flow => { flow.name = name; }); return editor.flush(); }
    try { await client.save({ ...workflow, name }); return true; } catch (error) { say(error); return false; }
  }
  async function destroy({ id, name, cards }: Workflow) {
    const timers = starters.of(id), count = cards.length - 1, running = client.run.value?.workflowId === id && client.run.value.state !== 'done';
    const agreed = await confirmAction({ title: `Delete “${name}”?`, tone: 'danger', confirmLabel: 'Delete workflow', items: timers.map(timer => ({ name: timer.name, kind: 'timer' as const, description: 'Starts this workflow, and will start none' })),
      description: `${count === 1 ? 'Its card is' : `Its ${count} cards are`} deleted with it. Your scenes and slides stay.${running ? ' It is running now, and goes on until its end.' : ''}` });
    if (!agreed) return;
    try {
      if (draft.value?.id === id) { rehearsal.stop(); if (!await editor.flush()) return; }
      await client.remove(id);
      for (const timer of timers) await starters.set(timer.id, null);
      toast.success('Workflow deleted', { description: name });
    } catch (error) { say(error); }
  }
  /** Lets a timer start the open workflow, or not any more. */
  async function toggleStarter(id: string) {
    const timer = starters.all.value.find(timer => timer.id === id), { id: open, name } = draft.value!;
    if (!timer) return;
    const on = timer.workflowId !== open || !timer.on, before = on && timer.workflowId && timer.workflowId !== open ? client.workflows.value.find(({ id }) => id === timer.workflowId)?.name : undefined;
    const { saved, woken } = await starters.set(id, on ? open : null);
    if (!saved) return;
    const more = [before && `It started “${before}” before.`, woken && `Its ${woken === 1 ? 'other action runs' : `${woken} other actions run`} again too.`].filter(Boolean).join(' ');
    if (on) toast.success(`“${name}” starts when ${timer.name} ends`, { description: more || undefined }); else toast.success(`${timer.name} no longer starts “${name}”`);
  }

  return { addNext, addShow, addMusic, change, connect, setWhen, removeLine, setScreen, remove, moveCard, tidyUp, create, duplicate, rename, destroy, toggleStarter };
}
export type WorkflowActions = ReturnType<typeof useWorkflowActions>;
