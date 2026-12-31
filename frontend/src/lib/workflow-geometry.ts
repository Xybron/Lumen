import { linesFrom, placeOf, startOf } from '../../../shared/workflows.js';
import type { WorkflowCard, WorkflowFlow, WorkflowWhen } from '../../../shared/workflows';

/** The canvas of workflows: where cards sit, how the lines run between them, and what of it is in view.
 * Its unit is a pixel at 100 %. */
export const CARD_WIDTH = 196;
export const ZOOM = { least: .25, most: 2.2, /** Below this nobody can read the cards. */ readable: .62 };
const TALL = 170, SMALL = 60, COLUMN = 370, ROW = 206, FIRST_COLUMN = 306;

export interface Point { x: number; y: number }
export interface Box { left: number; top: number; right: number; bottom: number }
export interface View extends Point { z: number }

type Kind = WorkflowCard['kind'];
export const heightOf = ({ kind }: { kind: Kind }) => kind === 'show' ? TALL : SMALL;
export const clamp = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));
export const snap = (value: number, step = 5) => Math.round(value / step) * step;
const boxOf = (card: WorkflowCard): Box => ({ left: card.x, top: card.y, right: card.x + CARD_WIDTH, bottom: card.y + heightOf(card) });
const inside = ({ x, y }: Point, box: Box, wide: number, high: number) => x > box.left - wide && x < box.right + wide && y > box.top - high && y < box.bottom + high;

/** A line's way, and where its condition sits on it. */
export interface Way extends Point { d: string; /** It goes round, to an earlier card. */ back: boolean; right: number }

/** Where a line leaves a card, and where it comes in. */
export const exitOf = (card: WorkflowCard): Point => ({ x: card.x + CARD_WIDTH, y: card.y + heightOf(card) / 2 });
export const entryOf = (card: WorkflowCard): Point => ({ x: card.x, y: card.y + heightOf(card) / 2 });
export function curve(s: Point, t: Point, bend: number) { return `M${s.x} ${s.y}C${s.x + bend} ${s.y} ${t.x - bend} ${t.y} ${t.x} ${t.y}`; }

export function route(from: WorkflowCard, to: WorkflowCard, cards: readonly WorkflowCard[]): Way {
  const s = exitOf(from), t = entryOf(to), dx = t.x - s.x;
  if (dx < 36) return around(from, to, cards);
  const bend = Math.max(44, dx * .5);
  const at = (k: number): Point => {
    const j = 1 - k, mix = (a: number, b: number, c: number, d: number) => j * j * j * a + 3 * j * j * k * b + 3 * j * k * k * c + k * k * k * d;
    return { x: mix(s.x, s.x + bend, t.x - bend, t.x), y: mix(s.y, s.y, t.y, t.y) };
  };
  // The condition sits on a free stretch, if there is one.
  const spots = [.5, .42, .58, .34, .66, .26, .74, .18, .82].map(at);
  return { d: curve(s, t, bend), back: false, right: t.x, ...(spots.find(spot => !cards.some(card => inside(spot, boxOf(card), 46, 16))) ?? spots[0]!) };
}

/** Back to an earlier card: over or under both, on the side where fewer cards are in the way. */
function around(from: WorkflowCard, to: WorkflowCard, cards: readonly WorkflowCard[]): Way {
  const s = exitOf(from), t = entryOf(to), side = 42, away = 44;
  const inWay = (y: number) => cards.filter(card => { const box = boxOf(card); return y > box.top - 14 && y < box.bottom + 14 && box.left < s.x + side && box.right > t.x - side; }).length;
  const under = Math.max(boxOf(from).bottom, boxOf(to).bottom) + away, over = Math.min(from.y, to.y) - away, y = inWay(over) < inWay(under) ? over : under;
  const points = [s, { x: s.x + side, y: s.y }, { x: s.x + side, y }, { x: t.x - side, y }, { x: t.x - side, y: t.y }, t];
  const near = (p: Point, q: Point) => { const far = Math.hypot(q.x - p.x, q.y - p.y) || 1, k = Math.min(20, far / 2) / far; return `${p.x + (q.x - p.x) * k} ${p.y + (q.y - p.y) * k}`; };
  const corners = points.slice(1, -1).map((p, i) => `L${near(p, points[i]!)}Q${p.x} ${p.y} ${near(p, points[i + 2]!)}`).join('');
  return { d: `M${s.x} ${s.y}${corners}L${t.x} ${t.y}`, x: (s.x + t.x) / 2, y, back: true, right: s.x + side };
}

/** The next free place to the right. A line with a condition is longer, so that its words fit on it. */
export function freeSpot(flow: WorkflowFlow, from: WorkflowCard, when: WorkflowWhen, kind: Kind): Point {
  const x = from.x + CARD_WIDTH + (when === 'now' ? 110 : 174), high = heightOf({ kind });
  let y = snap(from.y + (heightOf(from) - high) / 2);
  while (flow.cards.some(card => Math.abs(card.x - x) < CARD_WIDTH + 20 && y < card.y + heightOf(card) + 24 && y + high + 24 > card.y)) y += 20;
  return { x, y };
}
/** A card on its own, here or beside what is already here. */
export function besideOthers(flow: WorkflowFlow, { x, y }: Point): Point {
  while (flow.cards.some(card => Math.abs(card.x - x) < 40 && Math.abs(card.y - y) < 40)) { x += 30; y += 30; }
  return { x: snap(x), y: snap(y) };
}

/** Puts the cards in order: a column for every step from the start, and rows for every screen, in the order given. */
export function tidy(flow: WorkflowFlow, screens: readonly string[]): Map<string, Point> {
  const { cards, lines } = flow, start = startOf(flow), column = new Map([[start.id, 0]]), places = new Map<string, Point>();
  for (let turn = 0; turn < cards.length; turn++) for (const { from, to } of lines) if (column.has(from) && !column.has(to)) column.set(to, column.get(from)! + 1);
  const rest = cards.filter(card => card.kind !== 'start'), rowOf = (card: WorkflowCard) => { const place = placeOf(card), at = screens.indexOf(place ?? ''); return !place ? screens.length + 1 : at < 0 ? screens.length : at; };
  let y = 0;
  for (const row of [...new Set(rest.map(rowOf))].sort((a, b) => a - b)) {
    const depth = new Map<number, number>();
    // In a column, what was above stays above.
    for (const card of rest.filter(card => rowOf(card) === row).sort((a, b) => a.y - b.y)) {
      const at = column.get(card.id) ?? 1, used = depth.get(at) ?? 0;
      places.set(card.id, { x: FIRST_COLUMN + (at - 1) * COLUMN, y: y + used });
      depth.set(at, used + (card.kind === 'show' ? ROW : SMALL + 36));
    }
    y += Math.max(...depth.values());
  }
  const next = linesFrom(flow, start.id).map(({ to }) => cards.find(card => card.id === to)!), tops = next.map(card => places.get(card.id)!.y);
  const middle = next.length ? (Math.min(...tops) + Math.max(...next.map((card, i) => tops[i]! + heightOf(card)))) / 2 : SMALL / 2;
  places.set(start.id, { x: 0, y: snap(middle) - SMALL / 2 });
  return places;
}

/** Everything there is, with the lines that go round and the buttons beside the cards. */
export function boundsOf(flow: WorkflowFlow): Box {
  const boxes = flow.cards.map(boxOf), by = new Map(flow.cards.map(card => [card.id, card]));
  const loops = flow.lines.map(line => route(by.get(line.from)!, by.get(line.to)!, flow.cards)).filter(way => way.back);
  return { left: Math.min(...boxes.map(box => box.left)) - 14, right: Math.max(...boxes.map(box => box.right + 26), ...loops.map(way => way.right + 6)),
    top: Math.min(...boxes.map(box => box.top - 14), ...loops.map(way => way.y - 20)), bottom: Math.max(...boxes.map(box => box.bottom + 14), ...loops.map(way => way.y + 20)) };
}
/** The view that shows all of `box` in `area`. When that would be smaller than `least`, it begins at the top left instead. */
export function fitView(box: Box, area: Box, least: number): View {
  const z = clamp(least, Math.min((area.right - area.left) / (box.right - box.left), (area.bottom - area.top) / (box.bottom - box.top)), 1.1);
  const lay = (low: number, high: number, a: number, b: number) => (b - a) * z > high - low + 1 ? low - a * z : (low + high) / 2 - (a + b) / 2 * z;
  return { z, x: lay(area.left, area.right, box.left, box.right), y: lay(area.top, area.bottom, box.top, box.bottom) };
}
/** Zooms so that what is at this point of the page stays there. */
export function zoomAt(view: View, by: number, { x, y }: Point): View {
  const z = clamp(ZOOM.least, view.z * by, ZOOM.most);
  return { z, x: x - (x - view.x) * z / view.z, y: y - (y - view.y) * z / view.z };
}
/** How far the view has to move for this card to be seen whole. */
export function intoView(view: View, card: WorkflowCard, area: Box): Point {
  const shift = (from: number, size: number, low: number, high: number) => from < low ? low - from : from + size > high ? Math.max(low - from, high - from - size) : 0;
  return { x: shift(view.x + card.x * view.z, (CARD_WIDTH + 30) * view.z, area.left, area.right), y: shift(view.y + card.y * view.z, heightOf(card) * view.z, area.top, area.bottom) };
}
