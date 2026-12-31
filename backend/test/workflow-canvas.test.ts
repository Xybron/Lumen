import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTimerConfig, FOLLOW_PROGRAM, withTimerAfter } from '../../shared/timers.js';
import { cardOf, hasInstantLoop } from '../../shared/workflows.js';
import { beginPath, cardWords, holdPath, takeLines } from '../../shared/workflow-run.js';
import type { ShowCard, WorkflowCard, WorkflowFlow, WorkflowInput, WorkflowRun, WorkflowShows, WorkflowWhen } from '../../shared/workflows.js';
import { dockRun } from '../../frontend/src/lib/dock-workflow.js';
import { addAfter, canJoin, freeName, join, newWorkflow, removeCards, sharedSlides, showInstead, showOn, usualScreen, usualWhen, whensOf } from '../../frontend/src/lib/workflow-edit.js';
import { besideOthers, boundsOf, CARD_WIDTH, fitView, freeSpot, heightOf, intoView, route, tidy, zoomAt } from '../../frontend/src/lib/workflow-geometry.js';
import { cardMark, takenLines } from '../../frontend/src/lib/workflow-marks.js';
import { clockWords, runWords, sceneNeeded, slideName, timeWords, whenWords } from '../../frontend/src/lib/workflow-words.js';
import { WorkflowInputSchema } from '../src/workflow-schema.js';

const video = (shows: WorkflowShows) => shows.type !== 'scene' ? null : shows.sceneId === 'film' ? 'own' : shows.sceneId === 'clouds' ? 'behind' : null;
const show = (id: string, sceneId: string, x = 0, y = 0, outputId: string | null = null): ShowCard => ({ id, kind: 'show', shows: { type: 'scene', sceneId }, outputId, x, y });
const line = (from: string, to: string, when: WorkflowWhen) => ({ id: `${from}-${to}`, from, to, when });
/** A countdown's opening: the film, then the welcome; the stage shows “time is up” for a while. */
const opening = (): WorkflowInput => ({ name: 'Sunday opening', cards: [{ id: 'start', kind: 'start', x: 0, y: 160 }, show('b', 'film', 306, 0), show('c', 'welcome', 676, 0),
  show('d', 'time-up', 306, 206, 'stage'), show('e', FOLLOW_PROGRAM, 676, 206, 'stage'), { id: 'f', kind: 'music', does: 'fade-out', x: 306, y: 412 }],
lines: [line('start', 'b', 'now'), line('b', 'c', 'end'), line('start', 'd', 'now'), line('d', 'e', 30_000), line('start', 'f', 'now')] });
/** Three slides that go round. */
const round = (): WorkflowInput => ({ name: 'Before the service', cards: [{ id: 'start', kind: 'start', x: 0, y: 55 }, show('b', 'week', 306), show('c', 'youth', 652), show('d', 'welcome', 998)],
  lines: [line('start', 'b', 'now'), line('b', 'c', 10_000), line('c', 'd', 10_000), line('d', 'b', 10_000)] });
const covers = (a: WorkflowCard, b: WorkflowCard) => a.x < b.x + CARD_WIDTH && b.x < a.x + CARD_WIDTH && a.y < b.y + heightOf(b) && b.y < a.y + heightOf(a);
const apart = (flow: WorkflowFlow) => flow.cards.every(card => flow.cards.every(other => other === card || !covers(card, other)));

test('a line runs from card to card, with its condition on a free stretch', () => {
  const { cards } = opening(), way = route(cards[1]!, cards[2]!, cards);
  assert.match(way.d, /^M502 85C.* 676 85$/); assert.equal(way.back, false);
  assert.deepEqual([way.x, way.y], [589, 85]);
  // A third card in the middle of the way: the condition moves aside.
  const between = show('x', 'week', 500, 0), wide = route(cards[1]!, show('y', 'week', 1100, 0), [...cards, between]);
  assert.ok(wide.x < between.x - 40 || wide.x > between.x + CARD_WIDTH + 40, `${wide.x}`);
});

test('a line back goes round, on the side with fewer cards', () => {
  const { cards } = round(), way = route(cards[3]!, cards[1]!, cards);
  assert.equal(way.back, true); assert.ok(way.y > 170 || way.y < 0); assert.equal(way.x, (998 + CARD_WIDTH + 306) / 2);
  const crowded = [...cards, show('x', 'week', 652, 206)], over = route(cards[3]!, cards[1]!, crowded);
  assert.ok(over.y < 0, 'not behind the card below');
  assert.ok(boundsOf({ ...round(), cards }).bottom > 170 + 40 || boundsOf({ ...round(), cards }).top < -40, 'the way round belongs to the picture');
});

test('new cards find a free place, and Tidy up puts every card where nothing covers it', () => {
  const flow = opening(), start = flow.cards[0]!;
  for (let i = 0; i < 6; i++) addAfter(flow, { card: `n${i}`, line: `l${i}` }, i % 2 ? start : cardOf(flow, 'b')!, i === 4 ? { kind: 'music' } : { kind: 'show', shows: { type: 'scene', sceneId: 'week' }, outputId: null }, 10_000);
  assert.ok(apart(flow));
  assert.ok(freeSpot(flow, start, 'end', 'show').x > freeSpot(flow, start, 'now', 'show').x, 'room for the words of a condition');
  assert.deepEqual(besideOthers(flow, { x: 303, y: 2 }), { x: 365, y: 60 });
  for (const messy of [flow, opening(), round()]) {
    for (const card of messy.cards) Object.assign(card, { x: 40, y: 40 });
    for (const [id, place] of tidy(messy, ['program', 'stage'])) Object.assign(cardOf(messy, id)!, place);
    assert.ok(apart(messy), messy.name);
    const by = new Map(messy.cards.map(card => [card.id, card]));
    assert.equal(by.get('start')!.x, 0); assert.ok(messy.lines.filter(({ from }) => from === 'start').every(({ to }) => by.get(to)!.x === 306));
  }
  const tidied = opening();
  for (const [id, place] of tidy(tidied, ['program', 'stage'])) Object.assign(cardOf(tidied, id)!, place);
  assert.deepEqual(tidied.cards.map(({ x, y }) => [x, y]), [[0, 205], [306, 0], [676, 0], [306, 206], [676, 206], [306, 412]]);
});

test('the view shows everything, stays readable when asked, and zooms around the pointer', () => {
  const area = { left: 236, top: 74, right: 1254, bottom: 600 }, box = boundsOf(opening()), all = fitView(box, area, .3);
  assert.ok(box.left * all.z + all.x >= area.left - 1 && box.right * all.z + all.x <= area.right + 1);
  assert.ok(box.top * all.z + all.y >= area.top - 1 && box.bottom * all.z + all.y <= area.bottom + 1);
  const readable = fitView(boundsOf(round()), { left: 20, top: 74, right: 370, bottom: 500 }, .62);
  assert.equal(readable.z, .62); assert.equal(Math.round(readable.x + boundsOf(round()).left * .62), 20, 'it begins with the first card');
  const near = zoomAt({ x: 10, y: 20, z: 1 }, 1.5, { x: 300, y: 200 });
  assert.equal((300 - near.x) / near.z, 290); assert.equal((200 - near.y) / near.z, 180);
  assert.equal(zoomAt({ x: 0, y: 0, z: 2 }, 3, { x: 0, y: 0 }).z, 2.2);
  assert.deepEqual(intoView({ x: 0, y: 0, z: 1 }, show('x', 'week', 1200, 100), area), { x: 1254 - 1200 - CARD_WIDTH - 30, y: 0 });
});

test('a new line waits for the end of a video, for a time, or for nothing after the start', () => {
  const flow = opening();
  assert.equal(usualWhen(cardOf(flow, 'start')!, video), 'now'); assert.equal(usualWhen(cardOf(flow, 'b')!, video), 'end'); assert.equal(usualWhen(cardOf(flow, 'c')!, video), 10_000);
  assert.equal(join(flow, 'x', 'c', 'b', video), true); assert.equal(flow.lines.at(-1)!.when, 10_000);
  for (const [from, to] of [['c', 'b'], ['c', 'c'], ['c', 'start']] as const) assert.equal(canJoin(flow, from, to), false);
  // Music has nothing to look at, so what follows it comes at once, unless that would go round without a stop.
  assert.equal(join(flow, 'y', 'f', 'd', video), true); assert.equal(flow.lines.at(-1)!.when, 'now');
  flow.lines.push(line('d', 'f', 'now'));
  assert.equal(hasInstantLoop(flow), true); flow.lines.pop();
  flow.lines = flow.lines.filter(({ id }) => id !== 'y'); flow.lines.push(line('d', 'f', 'now'));
  join(flow, 'y', 'f', 'd', video); assert.equal(flow.lines.at(-1)!.when, 10_000); assert.equal(hasInstantLoop(flow), false);
  assert.equal(whensOf(flow, flow.lines.at(-1)!, video).now, false); assert.equal(whensOf(flow, flow.lines[1]!, video).end, true); assert.equal(whensOf(flow, flow.lines[3]!, video).end, false);
});

test('a new card takes another screen when this one already changes at that moment', () => {
  const flow = opening(), start = cardOf(flow, 'start')!, screens = [null, 'stage', 'lobby'];
  assert.equal(usualScreen(flow, start, 'now', screens), 'lobby'); assert.equal(usualScreen(flow, start, 10_000, screens), null);
  assert.equal(usualScreen(flow, cardOf(flow, 'b')!, 'end', screens), 'stage'); assert.equal(usualScreen(flow, cardOf(flow, 'd')!, 5000, screens), 'stage');
  assert.equal(usualScreen(flow, start, 'now', [null, 'stage']), null, 'with every screen taken the last one wins');
});

test('what people change on the canvas is always something the station keeps', () => {
  const flow = opening(), accepted = () => WorkflowInputSchema.parse(flow);
  accepted(); WorkflowInputSchema.parse(round()); WorkflowInputSchema.parse(newWorkflow('New workflow'));
  // Without a film nothing can wait for its end, and with one again it does.
  const film = cardOf(flow, 'b') as ShowCard, after = () => flow.lines.find(({ id }) => id === 'b-c')!.when;
  showInstead(flow, film, { type: 'scene', sceneId: 'week' }, video); assert.equal(after(), 10_000); accepted();
  showInstead(flow, film, { type: 'scene', sceneId: 'film' }, video); assert.equal(after(), 'end');
  // Moving clouds behind words can be waited for, but nobody means that until they say so.
  showInstead(flow, film, { type: 'scene', sceneId: 'clouds' }, video); assert.equal(after(), 'end'); assert.equal(usualWhen(film, video), 10_000);
  showInstead(flow, film, { type: 'scene', sceneId: 'film' }, video);
  assert.equal(showOn(cardOf(flow, 'e') as ShowCard, null), false, 'Program can’t follow itself'); assert.equal(showOn(film, 'lobby'), true); accepted();
  removeCards(flow, ['b', 'start']); accepted(); assert.deepEqual(flow.lines.map(({ id }) => id), ['start-d', 'd-e', 'start-f']);
});

test('two slides of one presentation on two screens are pointed out', () => {
  const slide = (id: string, itemId: string, outputId: string | null, channelId = 'news'): ShowCard => ({ id, kind: 'show', shows: { type: 'slide', channelId, itemId }, outputId, x: 0, y: 0 });
  const flow = (...cards: ShowCard[]) => ({ cards, lines: [] });
  assert.deepEqual([...sharedSlides(flow(slide('a', 'one', null), slide('b', 'two', 'stage'), slide('c', 'three', 'stage', 'other')))], ['a', 'b']);
  assert.equal(sharedSlides(flow(slide('a', 'one', null), slide('b', 'two', null), slide('c', 'one', 'stage'))).size, 2);
  assert.equal(sharedSlides(flow(slide('a', 'one', null), slide('b', 'one', 'stage'))).size, 0);
});

test('names, times and conditions in words', () => {
  assert.equal(freeName([], 'New workflow'), 'New workflow'); assert.equal(freeName(['new workflow', 'New workflow 2'], 'New workflow'), 'New workflow 3');
  assert.deepEqual([5000, 60_000, 90_000, 3_600_000, 0].map(timeWords), ['5 s', '1 min', '1 min 30 s', '1 h', '0 s']);
  assert.deepEqual([0, 9_100, 151_000, 3_661_000, -5].map(clockWords), ['0:00', '0:10', '2:31', '1:01:01', '0:00']);
  assert.deepEqual((['now', 'end', 'next', 30_000] as const).map(when => whenWords(when)), ['At once', 'When it ends', 'When I press Next', 'After 30 s']);
  // A time begins where the video of its card ends. Minutes with seconds are too long between two cards then.
  assert.deepEqual((['now', 'end', 'next', 30_000, 60_000, 90_000, 5_400_000] as const).map(when => whenWords(when, true)),
    ['At once', 'When it ends', 'When I press Next', '30 s after it ends', '1 min after it ends', '1:30 after it ends', '1:30:00 after it ends']);
  const items = [{ id: 'h', title: 'News', type: 'section' }, { id: 'a', title: '', type: 'announcement' }, { id: 'b', title: 'Youth', type: 'announcement' }] as const;
  assert.deepEqual(['a', 'b', 'h', 'x'].map(id => slideName(items, id)), ['Slide 1', 'Youth', null, null]);
});

const names = { start: 'Start', b: 'Church video', c: 'Welcome', d: 'Time is up', e: 'Follow Program', f: 'Music fades out' };
const screen = (id: string) => id === 'stage' ? 'Stage screen' : 'the “Program” screen';
function running(flow = opening(), now = 0): WorkflowRun {
  const { path } = beginPath(flow, 'start', now);
  return { id: 'run', workflowId: 'w', name: flow.name, state: 'running', why: null, step: 1, startedAt: now, endedAt: null, timer: null, flow, names, path, still: {}, passed: null };
}
const say = (run: WorkflowRun, now = 0) => { const { sign, time, title, text } = runWords(run, now, screen); return [sign, time, title, text]; };

test('a running workflow says what is on, how long it takes and what comes next', () => {
  const run = running(), film = run.path.waits.find(({ kind }) => kind === 'end')!;
  run.still = { program: 'loading' };
  assert.deepEqual(say(run), ['loading', '', 'Church video', 'Its video is loading.']);
  run.still = {}; Object.assign(film, { at: 151_000, total: 151_000 });
  assert.deepEqual(say(run, 1000), ['time', '2:30', 'Church video', 'Next: Welcome']);
  run.still = { program: 'paused' }; film.at = null;
  assert.deepEqual(say(run), ['paused', '', 'Church video', 'Its video is paused.']);
  run.still = {}; run.passed = { card: 'b', message: 'It has no video, so it moves on after 10 seconds.' }; film.at = 10_000;
  assert.deepEqual(say(run), ['time', '0:10', 'Church video', 'It has no video, so it moves on after 10 seconds.']);
  takeLines(run.path, run.flow, ['b-c'], 10_000); run.passed = { card: 'b', message: 'Its video could not be played.' };
  assert.deepEqual(say(run, 10_000), ['time', '0:20', 'Welcome', 'Church video was skipped. Its video could not be played.']);
  run.passed = null;
  assert.deepEqual(say(run, 10_000), ['time', '0:20', 'Welcome', 'Next: Stage screen follows Program']);
  takeLines(run.path, run.flow, ['d-e'], 30_000); run.state = 'done';
  assert.deepEqual(say(run, 30_000), ['done', '', 'Welcome stays', 'Done. The screens are yours.']);
});

test('it says why it waits', () => {
  const by = running(round()); by.flow.lines[1]!.when = 'next'; by.path = beginPath(by.flow, 'start', 0).path; by.names = { ...names, b: 'This week', c: 'Youth night' };
  assert.deepEqual(say(by), ['next', '', 'This week', 'Next: Youth night, when you press Next']);
  const run = running(); holdPath(run.path, 5000); run.state = 'paused';
  assert.deepEqual(say(run), ['paused', '', 'Church video', 'Paused. Next: Welcome']);
  run.why = { kind: 'changed', places: ['program'] }; assert.deepEqual(say(run), ['alert', '', 'Program was changed', 'Sunday opening waits for you.']);
  run.why = { kind: 'changed', places: ['program', 'stage'] }; assert.equal(say(run)[2], 'Program and Stage screen were changed');
  run.why = { kind: 'changed', places: ['output_program'] }; assert.equal(say(run)[2], 'The “Program” screen was changed');
  run.why = { kind: 'restart' }; assert.deepEqual(say(run).slice(2), ['Lumen was restarted', 'Sunday opening waits at Church video.']);
  run.why = { kind: 'late' }; assert.equal(say(run)[2], 'This computer was asleep');
  run.why = { kind: 'stuck' }; run.passed = { card: 'c', message: 'Its scene was deleted.' };
  assert.deepEqual(say(run).slice(2), ['What comes next can’t be shown', 'Welcome: Its scene was deleted.']);
});

test('its tab on the dock says when the next change comes, or that it waits for someone', () => {
  const run = running(), film = run.path.waits.find(({ kind }) => kind === 'end')!, tab = (now = 0) => { const says = dockRun(run, now, screen); return says && [says.sign, says.text, says.warning]; };
  assert.equal(dockRun(null, 0, screen), null);
  run.still = { program: 'loading' }; assert.deepEqual(tab(), ['dot', '…', false]);
  run.still = { program: 'engine' }; assert.deepEqual(tab(), ['dot', 'Engine off', true]);
  run.still = {}; Object.assign(film, { at: 151_000, total: 151_000 }); assert.deepEqual(tab(1000), ['dot', '2:30', false]);
  assert.equal(dockRun(run, 1000, screen)!.title, 'Sunday opening: Church video. Next: Welcome');
  run.passed = { card: 'c', message: 'Its scene was deleted.' }; assert.deepEqual(tab(1000), ['dot', '2:30', true], 'something was skipped'); run.passed = null;
  run.still = { program: 'paused' }; film.at = null; assert.deepEqual(tab(), ['pause', 'Paused', true], 'someone paused its video');
  run.still = {}; film.at = 151_000; holdPath(run.path, 5000); run.state = 'paused'; assert.deepEqual(tab(), ['pause', 'Paused', true]);
  run.why = { kind: 'changed', places: ['program'] }; assert.deepEqual(tab(), ['pause', 'Paused', true]); assert.equal(dockRun(run, 0, screen)!.title, 'Program was changed. Sunday opening waits for you.');
  run.state = 'done'; assert.equal(tab(), null, 'only a tab again');
  const by = running(round()); by.flow.lines[1]!.when = 'next'; by.path = beginPath(by.flow, 'start', 0).path; assert.equal(dockRun(by, 0, screen)!.text, 'Your turn');
});

test('what is on another screen says where', () => {
  const flow = opening();
  assert.deepEqual(['b', 'd', 'e', 'f'].map(id => cardWords(flow, names, id, screen)), ['Church video', 'Time is up on Stage screen', 'Stage screen follows Program', 'Music fades out']);
  const run = running({ ...opening(), lines: opening().lines.filter(({ from }) => from === 'start') });
  assert.equal(runWords(run, 0, screen).next, '');
});

test('a card says whether its screen shows it, and how much of its time is over', () => {
  const run = running(), film = run.path.waits.find(({ kind }) => kind === 'end')!, mark = (id: string, now = 0) => cardMark(run, id, now);
  run.still = { program: 'loading' }; assert.deepEqual(mark('b'), { live: true, reached: true, time: 'Loading', part: 0 });
  run.still = {}; Object.assign(film, { at: 40_000, total: 40_000 });
  assert.deepEqual(mark('b', 10_000), { live: true, reached: true, time: '0:30', part: .25 }); assert.deepEqual(mark('d', 15_000), { live: true, reached: true, time: '0:15', part: .5 });
  assert.deepEqual(mark('c'), { live: false, reached: false, time: '', part: 0 }); assert.equal(mark('start').live, false);
  // Held: the time stands still where it was.
  holdPath(run.path, 10_000); run.state = 'paused'; assert.equal(mark('b', 25_000).time, '0:30');
  // What someone else put on Program is not this card any more.
  run.why = { kind: 'changed', places: ['program'] }; assert.equal(mark('b').live, false); assert.equal(mark('d').live, true);
  run.state = 'done'; assert.equal(mark('d').time, '');
});

test('a light goes along each line once it is taken', () => {
  const first = running(), later = structuredClone(first);
  assert.deepEqual(takenLines(null, first), ['start-b', 'start-d', 'start-f'], 'all that comes with the start');
  assert.deepEqual(takenLines(first, structuredClone(first)), [], 'other news of the same step');
  takeLines(later.path, later.flow, ['b-c'], 10_000); later.step = 2; assert.deepEqual(takenLines(first, later), ['b-c']);
  assert.deepEqual(takenLines(null, { ...later, step: 5 }), [], 'nothing for whoever opens the page halfway');
  assert.deepEqual(takenLines({ ...later, id: 'other' }, first), ['start-b', 'start-d', 'start-f'], 'another run begins anew');
});

test('a line that goes round has its light each time, and one that was given up has none', () => {
  const run = running(round()), step = (line: string, now: number) => { const before = structuredClone(run); takeLines(run.path, run.flow, [line], now); run.step += 1; return takenLines(before, run); };
  for (const [at, line] of ['b-c', 'c-d', 'd-b', 'b-c'].entries()) assert.deepEqual(step(line, (at + 1) * 10_000), [line]);
  // The film leads on to the welcome or, a little later, to the week. Once the welcome is there, the other line waits no more.
  const flow: WorkflowInput = { name: 'Two ways', cards: [{ id: 'start', kind: 'start', x: 0, y: 0 }, show('b', 'film'), show('c', 'welcome'), show('d', 'week'), show('e', 'youth')], lines: [line('start', 'b', 'now'), line('b', 'c', 5000), line('b', 'd', 'end'), line('b', 'e', 'next')] };
  const two = running(flow), before = structuredClone(two); takeLines(two.path, two.flow, ['b-c'], 5000); two.step = 2;
  assert.deepEqual(takenLines(before, two), ['b-c']);
});

test('whoever deletes a scene hears what still switches to it', () => {
  const timer = (enabled: boolean, sceneId: string) => ({ name: 'Service countdown', timer: withTimerAfter(defaultTimerConfig(), { enabled, when: 'always', steps: [{ id: 'a', type: 'scene', sceneId, outputId: null }] }) });
  assert.equal(sceneNeeded('welcome', [opening()], []), '“Sunday opening” still uses it.');
  assert.equal(sceneNeeded('welcome', [opening()], [timer(true, 'welcome'), { name: 'News' }]), '“Sunday opening” and “Service countdown” still use it.');
  assert.equal(sceneNeeded('welcome', [], [timer(false, 'welcome')]), '', 'switched off, a timer shows nothing');
  assert.equal(sceneNeeded('offering', [opening()], [timer(true, 'welcome')]), '');
});
