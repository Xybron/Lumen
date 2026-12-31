import { FOLLOW_PROGRAM } from '../../../shared/timers.js';
import { cardOf, closesInstantLoop, linesFrom, PROGRAM, WORKFLOW_LIMITS } from '../../../shared/workflows.js';
import type { ShowCard, WorkflowCard, WorkflowFlow, WorkflowInput, WorkflowLine, WorkflowShows, WorkflowWhen } from '../../../shared/workflows';
import { freeSpot, type Point } from './workflow-geometry';

/** Every change people can make on the canvas. None of them leads to something the station would refuse. */

/** What a new line waits for if its card has no video that ends. */
export const USUAL_MS = 10_000;
/** The times that can be chosen with one click. */
export const TIMES_MS = [5_000, 10_000, 30_000, 60_000, 300_000] as const;

/** Whether what a card shows has a video that ends: one of its own, or only one behind words. */
export type HasVideo = (shows: WorkflowShows) => 'own' | 'behind' | null;
const videoOn = (card: WorkflowCard, video: HasVideo) => card.kind === 'show' ? video(card.shows) : null;

/** What a line waits for until someone chooses: the end of a video, some time to look at anything else, and nothing after the start. */
export const usualWhen = (from: WorkflowCard, video: HasVideo): WorkflowWhen => from.kind !== 'show' ? 'now' : videoOn(from, video) === 'own' ? 'end' : USUAL_MS;

/** Whether a line may go from one card to the other. */
export const canJoin = (flow: WorkflowFlow, from: string, to: string) => from !== to && cardOf(flow, to)?.kind !== 'start'
  && flow.lines.length < WORKFLOW_LIMITS.lines && !flow.lines.some(line => line.from === from && line.to === to);
export function join(flow: WorkflowFlow, id: string, from: string, to: string, video: HasVideo) {
  if (!canJoin(flow, from, to)) return false;
  const when = usualWhen(cardOf(flow, from), video);
  // A way round with nothing to wait for would never stop for a moment.
  flow.lines.push({ id, from, to, when: when === 'now' && closesInstantLoop(flow, { from, to }) ? USUAL_MS : when });
  return true;
}
/** What this line can wait for. */
export function whensOf(flow: WorkflowFlow, line: WorkflowLine, video: HasVideo) {
  const others = { ...flow, lines: flow.lines.filter(other => other !== line) };
  return { end: !!videoOn(cardOf(flow, line.from), video), now: !closesInstantLoop(others, line) };
}

/** Another screen, when this one already changes at that moment. */
export function usualScreen(flow: WorkflowFlow, from: WorkflowCard, when: WorkflowWhen, screens: readonly (string | null)[]): string | null {
  const taken = linesFrom(flow, from.id).filter(line => line.when === when).map(line => cardOf(flow, line.to)).filter(card => card.kind === 'show').map(card => card.outputId);
  if (when === 'now' && from.kind === 'show') taken.push(from.outputId);
  const first = from.kind === 'show' ? from.outputId : null;
  return [first, ...screens].find(screen => !taken.includes(screen)) ?? null;
}
export const hasRoom = (flow: WorkflowFlow) => flow.cards.length < WORKFLOW_LIMITS.cards;
type NewCard = { kind: 'music' } | { kind: 'show'; shows: WorkflowShows; outputId: string | null };
/** A card after another one, in the next free place unless one was chosen. */
export function addAfter(flow: WorkflowFlow, ids: { card: string; line: string }, from: WorkflowCard, card: NewCard, when: WorkflowWhen, at?: Point): WorkflowCard {
  const place = at ?? freeSpot(flow, from, when, card.kind), made: WorkflowCard = card.kind === 'music' ? { id: ids.card, kind: 'music', does: 'fade-out', ...place } : { id: ids.card, ...card, ...place };
  flow.cards.push(made);
  flow.lines.push({ id: ids.line, from: from.id, to: made.id, when });
  return made;
}

export function removeCards(flow: WorkflowFlow, ids: readonly string[]) {
  const gone = new Set(flow.cards.filter(card => card.kind !== 'start' && ids.includes(card.id)).map(card => card.id));
  flow.cards = flow.cards.filter(card => !gone.has(card.id));
  flow.lines = flow.lines.filter(line => !gone.has(line.from) && !gone.has(line.to));
}
export function showOn(card: ShowCard, outputId: string | null) {
  // Program itself has nothing to follow.
  if (outputId === null && card.shows.type === 'scene' && card.shows.sceneId === FOLLOW_PROGRAM) return false;
  card.outputId = outputId;
  return true;
}
/** Shows something else. What waited for the end of the video waits some time instead, when there is none any more, and the other way round. */
export function showInstead(flow: WorkflowFlow, card: ShowCard, shows: WorkflowShows, video: HasVideo) {
  const before = video(card.shows), after = video(shows);
  card.shows = shows;
  for (const line of linesFrom(flow, card.id)) {
    if (line.when === 'end' && !after) line.when = USUAL_MS;
    else if (line.when === USUAL_MS && after === 'own' && before !== 'own') line.when = 'end';
  }
}

export const newWorkflow = (name: string): WorkflowInput => ({ name, cards: [{ id: 'start', kind: 'start', x: 0, y: 0 }], lines: [] });
/** A name nobody has yet: “New workflow”, “New workflow 2”. */
export function freeName(names: readonly string[], wanted: string) {
  const taken = new Set(names.map(name => name.trim().toLocaleLowerCase())), room = wanted.slice(0, WORKFLOW_LIMITS.name - 4).trim();
  for (let number = 1; ; number++) { const name = number === 1 ? room : `${room} ${number}`; if (!taken.has(name.toLocaleLowerCase())) return name; }
}

/** Slides of one presentation that this wants on two screens. It is on one slide at a time, so they would change each other. */
export function sharedSlides(flow: WorkflowFlow): Set<string> {
  const slides = flow.cards.filter((card): card is ShowCard & { shows: { type: 'slide' } } => card.kind === 'show' && card.shows.type === 'slide');
  return new Set(slides.filter(card => slides.some(other => other.shows.channelId === card.shows.channelId && other.shows.itemId !== card.shows.itemId
    && (other.outputId ?? PROGRAM) !== (card.outputId ?? PROGRAM))).map(card => card.id));
}
