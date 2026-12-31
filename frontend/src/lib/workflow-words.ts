import { timerAfter } from '../../../shared/timers.js';
import { cardOf, PROGRAM, placeOf } from '../../../shared/workflows.js';
import { cardWords, pathNow } from '../../../shared/workflow-run.js';
import type { Workflow, WorkflowRun, WorkflowWhen } from '../../../shared/workflows';
import type { Channel, Item } from '@/types';
import { list, sentence } from './timer-actions';

/** What people read about workflows, on the canvas and while one runs. */

/** 90 000 → “1 min 30 s” */
export function timeWords(ms: number) {
  const seconds = Math.round(ms / 1000), parts = [[Math.floor(seconds / 3600), 'h'], [Math.floor(seconds % 3600 / 60), 'min'], [seconds % 60, 's']] as const;
  return parts.filter(([amount]) => amount).map(([amount, unit]) => `${amount} ${unit}`).join(' ') || '0 s';
}
/** 151 000 → “2:31” */
export function clockWords(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000)), hours = Math.floor(seconds / 3600), two = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${two(Math.floor(seconds % 3600 / 60))}:${two(seconds % 60)}` : `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}
/** `ends`: its card has a video that ends, so a time begins there. The words have to fit between two cards. */
export function whenWords(when: WorkflowWhen, ends = false) {
  if (typeof when !== 'number') return when === 'now' ? 'At once' : when === 'end' ? 'When it ends' : 'When I press Next';
  const time = timeWords(when);
  return ends ? `${time.split(' ').length > 2 ? clockWords(when) : time} after it ends` : `After ${time}`;
}

/** A slide by the name the station uses as well (backend/src/remote/decks.ts). Headings between slides don't count. */
export function slideName(items: readonly Pick<Item, 'id' | 'title' | 'type'>[], id: string): string | null {
  const at = items.findIndex(item => item.id === id && item.type !== 'section');
  return at < 0 ? null : items[at]!.title || `Slide ${items.slice(0, at + 1).filter(item => item.type !== 'section').length}`;
}

/** What still switches to a scene by itself, for whoever is about to delete it. */
export function sceneNeeded(sceneId: string, workflows: readonly Pick<Workflow, 'name' | 'cards'>[], channels: readonly Pick<Channel, 'name' | 'timer'>[]) {
  const names = [...workflows.filter(({ cards }) => cards.some(card => card.kind === 'show' && card.shows.type === 'scene' && card.shows.sceneId === sceneId)),
    ...channels.filter(({ timer }) => { const after = timer && timerAfter(timer); return after?.acts && after.steps.some(step => step.type === 'scene' && step.sceneId === sceneId); })].map(({ name }) => `“${name}”`);
  return names.length ? `${list(names)} still ${names.length > 1 ? 'use' : 'uses'} it.` : '';
}

export type ScreenName = (id: string) => string;
export const placeWords = (place: string, screen: ScreenName) => place === PROGRAM ? 'Program' : screen(place);

/** A running workflow in two lines, with the time that is left or a sign for what it waits for. */
export interface RunWords { sign: 'time' | 'next' | 'loading' | 'paused' | 'alert' | 'done'; time: string; title: string; text: string; /** What Next leads to. */ next: string; warning: boolean }

export function runWords(run: WorkflowRun, now: number, screen: ScreenName): RunWords {
  const { flow, names, path } = run, { card, wait, next, byHand } = pathNow(path, flow);
  const phrase = (id: string) => cardWords(flow, names, id, screen);
  const ahead = next.length > 2 ? `${phrase(next[0]!)} and ${next.length - 1} more` : list(next.map(phrase));
  const at = card && cardOf(flow, card)?.kind !== 'start' ? phrase(card) : run.name;
  const words = { time: '', title: at, next: ahead, warning: false };
  if (run.state === 'done') {
    const last = path.on[PROGRAM];
    return { ...words, sign: 'done', title: last ? `${names[last]} stays` : run.name, text: 'Done. The screens are yours.', next: '' };
  }
  if (run.state === 'paused') {
    const waits = `${run.name} waits for you.`, { why } = run;
    if (!why) return { ...words, sign: 'paused', text: ahead ? `Paused. Next: ${ahead}` : 'Paused.' };
    if (why.kind === 'changed') return { ...words, sign: 'alert', warning: true, title: `${sentence(list(why.places.map(place => placeWords(place, screen))))} ${why.places.length > 1 ? 'were' : 'was'} changed`, text: waits };
    if (why.kind === 'restart') return { ...words, sign: 'alert', warning: true, title: 'Lumen was restarted', text: `${run.name} waits at ${at}.` };
    if (why.kind === 'late') return { ...words, sign: 'alert', warning: true, title: 'This computer was asleep', text: waits };
    return { ...words, sign: 'alert', warning: true, title: 'What comes next can’t be shown', text: run.passed ? `${names[run.passed.card]}: ${run.passed.message}` : waits };
  }
  const place = wait && placeOf(cardOf(flow, wait.card)), still = wait?.kind === 'end' && place ? run.still[place] : undefined;
  const left = wait?.at != null ? wait.at - now : null, shown = run.passed && Object.values(path.on).includes(run.passed.card);
  const text = run.passed ? shown ? run.passed.message : `${names[run.passed.card]} was skipped. ${run.passed.message}`
    : still === 'loading' ? 'Its video is loading.' : still === 'engine' ? 'Waiting for the engine.' : still === 'paused' ? 'Its video is paused.'
      : byHand ? `Next: ${ahead}, when you press Next` : `Next: ${ahead}`;
  return { ...words, text, warning: !!run.passed || still === 'paused', time: left === null ? '' : clockWords(left),
    sign: byHand ? 'next' : still === 'paused' ? 'paused' : left === null ? 'loading' : 'time' };
}
