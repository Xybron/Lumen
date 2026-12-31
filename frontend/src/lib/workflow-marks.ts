import { cardOf, linesFrom, placeOf } from '../../../shared/workflows.js';
import type { WorkflowRun } from '../../../shared/workflows';
import { clamp } from './workflow-geometry';
import { clockWords } from './workflow-words';

/** What a running workflow looks like on the canvas. */

export interface CardMark {
  /** Its screen shows it now. */ live: boolean;
  /** The run came here. */ reached: boolean;
  time: string;
  /** How much of its time is over, from 0 to 1. */ part: number;
}
const STILL = { loading: 'Loading', paused: 'Paused', engine: 'Waiting' };
export function cardMark(run: WorkflowRun, id: string, now: number): CardMark {
  const { path, flow, still, why, state } = run, place = placeOf(cardOf(flow, id));
  const live = !!place && path.on[place] === id && !(why?.kind === 'changed' && why.places.includes(place));
  const times = path.waits.filter(wait => wait.card === id && wait.kind !== 'next').map(({ at, left, total }) => ({ left: at !== null ? at - now : left, total }));
  const first = times.filter((time): time is { left: number; total: number | null } => time.left !== undefined).sort((a, b) => a.left - b.left)[0];
  return { live, reached: path.seen.includes(id), part: first?.total ? clamp(0, 1 - first.left / first.total, 1) : 0,
    time: state === 'done' ? '' : place && still[place] ? STILL[still[place]] : first ? clockWords(first.left) : '' };
}

/** The lines a run went along from one moment to the next. */
export function takenLines(before: WorkflowRun | null | undefined, { id, step, path, flow }: WorkflowRun): string[] {
  const old = before?.id === id ? before : null;
  // Whoever opens the page halfway doesn't see all of it once more.
  if (old ? old.step === step : step > 2) return [];
  const waited = (at: typeof path | undefined, line: string) => !!at?.waits.some(wait => wait.line === line);
  const there = (card: string) => { const place = placeOf(cardOf(flow, card)); return !place || path.on[place] === card; };
  const taken = flow.lines.filter(line => path.used.includes(line.id) && (!old?.path.used.includes(line.id) || waited(old.path, line.id) && !waited(path, line.id) && there(line.to))).map(line => line.id);
  // What comes at once follows each time round.
  for (const line of taken) for (const next of linesFrom(flow, flow.lines.find(({ id }) => id === line)!.to)) if (next.when === 'now' && !taken.includes(next.id)) taken.push(next.id);
  return taken;
}
