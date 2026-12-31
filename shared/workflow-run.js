// How a running workflow moves on. Pure: it knows no clock, no screen and no video, so the station runs the service
// with it, and the canvas rehearses with the very same rules. A line counts while its card is where it was put.
import { FOLLOW_PROGRAM } from './timers.js';
import { atOnce, cardOf, linesFrom, placeOf, PROGRAM } from './workflows.js';

const lineOf = (flow, id) => flow.lines.find(line => line.id === id);
const add = (list, id) => { if (!list.includes(id)) list.push(id); };
/** A time, whether it has begun or still waits for the end of a video. */
const timed = wait => wait.kind === 'after' || wait.then !== undefined;

/** Begins at one card. `cards` are the ones to carry out now, in order. */
export function beginPath(flow, card, now) {
  const path = { waits: [], on: {}, seen: [], used: [] };
  return { path, cards: arrive(path, flow, [{ to: card, root: null }], now, false) };
}
/** Takes these lines together, and every "At once" behind them. `byHand`: someone pressed Next. */
export function takeLines(path, flow, ids, now, byHand = false) {
  const lines = flow.lines.filter(line => ids.includes(line.id));
  path.waits = path.waits.filter(wait => !ids.includes(wait.line));
  for (const line of lines) add(path.used, line.id);
  return arrive(path, flow, lines.map(({ from, to }) => ({ to, root: from })), now, byHand);
}

function arrive(path, flow, steps, now, byHand) {
  // Each card once, with the card this moment began at. The list grows while it is read.
  const reached = new Map();
  for (const { to, root } of steps) {
    if (reached.has(to)) continue;
    reached.set(to, root);
    for (const line of linesFrom(flow, to)) if (line.when === 'now') { add(path.used, line.id); steps.push({ to: line.to, root: root ?? to }); }
  }
  const winner = new Map();
  for (const id of reached.keys()) { const place = placeOf(cardOf(flow, id)); if (place) winner.set(place, id); }
  for (const [place, id] of winner) {
    const before = path.on[place];
    // What was there is gone, and with it the end of its video and its Next. Its times go on only if this is what
    // it led to: "after 10 s the next slide, after a minute the stage message" are both meant, but slides that
    // go round end when something else takes their screen. Someone who pressed Next skipped the time to it as well.
    if (before && before !== id) {
      path.waits = path.waits.filter(wait => wait.card !== before || timed(wait) && reached.get(id) === before
        && !(byHand && placeOf(cardOf(flow, lineOf(flow, wait.line).to)) === place));
      beginTimes(path, before, now);
    }
    path.on[place] = id;
  }
  const come = [...reached.keys()].filter(id => { const place = placeOf(cardOf(flow, id)); return !place || winner.get(place) === id; });
  for (const id of come) {
    add(path.seen, id);
    path.waits = path.waits.filter(wait => wait.card !== id);
    for (const { id: line, when } of linesFrom(flow, id)) {
      if (when === 'now') continue;
      const ms = typeof when === 'number' ? when : null;
      path.waits.push({ card: id, line, kind: ms === null ? when : 'after', at: ms === null ? null : now + ms, total: ms });
    }
  }
  return come.map(id => cardOf(flow, id)).filter(card => card.kind !== 'start');
}

/** The times on a card's lines begin when its video has ended, if it ends: by itself, which only its picture says, or
 * because something waits for that. Of any other card they begin with the card. */
export const timesFromEnd = (flow, id, ends) => ends || linesFrom(flow, id).some(({ when }) => when === 'end');
/** So until then they wait for the video. */
export function waitForEnd(path, id) {
  for (const wait of path.waits) if (wait.card === id && wait.kind === 'after') Object.assign(wait, { kind: 'end', at: null, total: null, then: wait.total });
}
/** The video is over, or nobody sees it any more. If it was known when that would be, the countdown doesn't jump. */
export function beginTimes(path, id, now) {
  for (const wait of path.waits) if (wait.card === id && wait.then !== undefined) {
    const { then } = wait;
    delete wait.then; delete wait.left;
    Object.assign(wait, { kind: 'after', at: Math.min(wait.at ?? Infinity, now + then), total: then });
  }
}

/** A card that can't be shown is passed over: what was to follow it by itself comes now. */
export function passOver(path, flow, id) {
  const place = placeOf(cardOf(flow, id));
  if (place && path.on[place] === id) delete path.on[place];
  return path.waits.filter(wait => wait.card === id && wait.kind !== 'next').map(wait => wait.line);
}

const left = wait => wait.at ?? wait.left ?? Infinity;
/** What is counted down in front of the operator: the next change of Program, or else what comes first. */
export function leadingWait(path, flow) {
  const rank = wait => wait.kind === 'next' ? 2 : atOnce(flow, [lineOf(flow, wait.line).to]).some(id => placeOf(cardOf(flow, id)) === PROGRAM) ? 0 : 1;
  return [...path.waits].sort((a, b) => rank(a) - rank(b) || left(a) - left(b))[0] ?? null;
}
/** What Next does now: all that waits for it, or else what would come first by itself. */
export function nextLines(path, flow) {
  const asked = path.waits.filter(wait => wait.kind === 'next'), lead = leadingWait(path, flow);
  if (asked.length) return asked.map(wait => wait.line);
  return lead ? path.waits.filter(wait => wait.card === lead.card && lineOf(flow, wait.line).when === lineOf(flow, lead.line).when).map(wait => wait.line) : [];
}
/** Where it is, for everyone who watches: what Program shows of it, what it waits for, and what comes next. */
export function pathNow(path, flow) {
  const wait = leadingWait(path, flow), next = nextLines(path, flow).map(id => lineOf(flow, id));
  const offProgram = id => Number(placeOf(cardOf(flow, id)) !== PROGRAM);
  return { card: path.on[PROGRAM] ?? wait?.card ?? path.seen.at(-1) ?? null, wait, next: [...new Set(next.map(line => line.to))].sort((a, b) => offProgram(a) - offProgram(b)), byHand: next.some(line => line.when === 'next') };
}
/** A card in one phrase. What isn't on Program says where it is: `screen` knows what a screen is called. */
export function cardWords(flow, names, id, screen) {
  const card = cardOf(flow, id), name = names[id] ?? '';
  if (card?.kind !== 'show' || !card.outputId) return name;
  const where = screen(card.outputId);
  return card.shows.type === 'scene' && card.shows.sceneId === FOLLOW_PROGRAM ? `${where.charAt(0).toUpperCase()}${where.slice(1)} follows Program` : `${name} on ${where}`;
}

/** The screens that this still changes, or waits for. Only there does it matter that someone else changed one. */
export function placesAhead(path, flow) {
  const places = new Set(Object.entries(path.on).filter(([, id]) => path.waits.some(wait => wait.card === id)).map(([place]) => place));
  const ahead = path.waits.map(wait => lineOf(flow, wait.line).to);
  for (const id of ahead) {
    const place = placeOf(cardOf(flow, id));
    if (place) places.add(place);
    for (const { to } of linesFrom(flow, id)) if (!ahead.includes(to)) ahead.push(to);
  }
  return places;
}

/** Times stand still from here, and go on from where they were. A video doesn't: its own `left` is kept up to date. */
export function holdPath(path, now) {
  for (const wait of path.waits) if (wait.at !== null) { wait.left = Math.max(0, wait.at - now); wait.at = null; }
}
export function releasePath(path, now) {
  for (const wait of path.waits) if (wait.left !== undefined) { wait.at = now + wait.left; delete wait.left; }
}
