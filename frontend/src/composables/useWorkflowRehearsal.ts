import { onScopeDispose, ref, shallowRef } from 'vue';
import { beginPath, holdPath, nextLines, releasePath, takeLines, timesFromEnd, waitForEnd } from '../../../shared/workflow-run.js';
import type { WorkflowStep } from '../../../shared/workflow-run';
import { cardOf, startOf } from '../../../shared/workflows.js';
import type { ShowCard, Workflow, WorkflowCommand, WorkflowRun } from '../../../shared/workflows';
import { clamp } from '@/lib/workflow-geometry';
import type { WorkflowShown } from './useWorkflowShows';

/** A time passes this much faster, but never so fast that nobody can follow, and never for longer than this. */
const PACE = .15, SHORTEST_MS = 1600, LONGEST_MS = 6000, STAYS_MS = 6000;
/** For a video whose length isn't known. */
const SOME_VIDEO_MS = 20_000;

/** Plays a workflow through on the canvas alone, by the very rules the station has. No screen changes, and times are shortened. */
export function useWorkflowRehearsal({ ends, videoMs }: Pick<WorkflowShown, 'ends' | 'videoMs'>) {
  /** `now` is its own clock. It stands still in a pause, and runs fast. */
  const run = shallowRef<WorkflowRun | null>(null), now = ref(0);
  let frame = 0, last = 0, speed = 1;

  /** After every step: the videos of what came begin, and the next one takes a moment that is easy to watch. */
  function settle(came: WorkflowStep[] = [], patch: Partial<WorkflowRun> = {}) {
    const next = { ...run.value!, ...patch }, { path, flow } = next;
    for (const card of came) if (card.kind === 'show' && timesFromEnd(flow, card.id, ends(card.shows))) waitForEnd(path, card.id);
    for (const wait of path.waits) if (wait.kind === 'end' && wait.at === null && wait.left === undefined) {
      wait.total = (videoMs((cardOf(flow, wait.card) as ShowCard).shows) ?? SOME_VIDEO_MS) + (wait.then ?? 0); wait.at = now.value + wait.total;
    }
    const left = Math.min(...path.waits.map(wait => wait.at ?? Infinity)) - now.value;
    speed = Number.isFinite(left) && left > 0 ? left / clamp(SHORTEST_MS, left * PACE, LONGEST_MS) : 1;
    if (!path.waits.length && next.state === 'running') Object.assign(next, { state: 'done', endedAt: now.value });
    run.value = { ...next, step: next.step + 1 };
  }
  function tick(time: number) {
    const current = run.value;
    if (!current) return;
    const gone = Math.min(80, time - last); last = time;
    if (current.state === 'done') { speed = 1; now.value += gone; if (now.value - current.endedAt! > STAYS_MS) { stop(); return; } }
    if (current.state === 'running') {
      now.value += gone * speed;
      const { path, flow } = current, first = path.waits.filter(wait => wait.at !== null && wait.at <= now.value).sort((a, b) => a.at! - b.at!)[0];
      if (first) settle(takeLines(path, flow, path.waits.filter(wait => wait.card === first.card && wait.at === first.at).map(wait => wait.line), now.value));
    }
    frame = requestAnimationFrame(tick);
  }

  function start({ id, name, cards, lines }: Workflow, names: Record<string, string>, from?: string) {
    stop();
    const flow = JSON.parse(JSON.stringify({ cards, lines })) as Pick<Workflow, 'cards' | 'lines'>; now.value = 0;
    const { path, cards: first } = beginPath(flow, from ?? startOf(flow).id, 0);
    run.value = { id: 'rehearsal', workflowId: id, name, state: 'running', why: null, step: 0, startedAt: 0, endedAt: null, timer: null, flow, names, path, still: {}, passed: null };
    settle(first); last = performance.now(); frame = requestAnimationFrame(tick);
  }
  function stop() { cancelAnimationFrame(frame); run.value = null; }
  function command(type: WorkflowCommand['type']) {
    const current = run.value;
    if (!current) return;
    const { path, flow, state } = current;
    if (type === 'stop') stop();
    else if (state === 'done') return;
    else if (type === 'pause' && state === 'running') { holdPath(path, now.value); settle([], { state: 'paused' }); }
    else if (type === 'continue' || type === 'next') {
      if (state === 'paused') releasePath(path, now.value);
      settle(type === 'next' ? takeLines(path, flow, nextLines(path, flow), now.value, true) : [], { state: 'running' });
    }
  }
  onScopeDispose(stop);
  return { run, now, start, stop, command };
}
export type WorkflowRehearsal = ReturnType<typeof useWorkflowRehearsal>;
