// Workflows: cards are what people see, and the lines between them say when it moves on. The station keeps and
// runs them, the canvas changes them. What counts as a mistake is decided here, so that both agree.
// How a running one moves on is in workflow-run.js. Types are in workflows.d.ts.
import { timerRunId } from './timers.js';

export const WORKFLOW_LIMITS = Object.freeze({ workflows: 60, cards: 120, lines: 400, name: 80, minMs: 1000, maxMs: 4 * 3_600_000 });
/** The screen everybody knows. The others have their own ids. */
export const PROGRAM = 'program';

/** The screen a card changes. Null for the start and for music. */
export const placeOf = card => card?.kind === 'show' ? card.outputId ?? PROGRAM : null;
export const startOf = flow => flow.cards.find(card => card.kind === 'start');
export const cardOf = (flow, id) => flow.cards.find(card => card.id === id);
export const linesFrom = (flow, id) => flow.lines.filter(line => line.from === id);

/** Everything that comes in the same moment as this card: along every "At once", in the order it is done. */
export function atOnce(flow, ids) {
  const found = [...new Set(ids)];
  for (const id of found) for (const { when, to } of linesFrom(flow, id)) if (when === 'now' && !found.includes(to)) found.push(to);
  return found;
}
/** Would this line lead back to where it begins without anything to wait for? A loop needs a time or a Next in it. */
export const closesInstantLoop = (flow, { from, to }) => atOnce(flow, [to]).includes(from);
export const hasInstantLoop = flow => flow.lines.some(line => line.when === 'now' && closesInstantLoop(flow, line));

/** Cards that change one screen in the same moment. The last one wins. */
export function clashes(flow) {
  const found = new Set();
  const look = ids => {
    const places = new Map();
    for (const id of atOnce(flow, ids)) { const place = placeOf(cardOf(flow, id)); if (place) places.set(place, [...places.get(place) ?? [], id]); }
    for (const same of places.values()) if (same.length > 1) for (const id of same) found.add(id);
  };
  for (const { id } of flow.cards) {
    look([id]);
    const moments = new Map();
    for (const { when, to } of linesFrom(flow, id)) if (when !== 'now') moments.set(when, [...moments.get(when) ?? [], to]);
    for (const ids of moments.values()) look(ids);
  }
  return found;
}
/** Cards that no line leads to, so they never come. */
export const looseCards = flow => new Set(flow.cards.filter(card => card.kind !== 'start' && !flow.lines.some(line => line.to === card.id)).map(card => card.id));
/** Whether Start would do anything. */
export const canStart = flow => linesFrom(flow, startOf(flow)?.id).length > 0;

/**
 * The id of a showing whose videos play once, even with Loop on, because a line waits for their end. Like a
 * timer's, it is marked in the id: the saved forms of Program and the screens have no other place for it that an
 * older Lumen would accept, and an engine that starts again halfway still knows it. `fromMs`: where they go on.
 */
export const onceRunId = (unique, fromMs = 0) => timerRunId(`once_${Math.max(0, Math.round(fromMs))}_${unique}`);
export function onceRun(id) {
  const from = /^timer_once_(\d+)_/.exec(id ?? '')?.[1];
  return from === undefined ? null : { fromMs: Number(from) };
}
