import test from 'node:test';
import assert from 'node:assert/strict';
import { canStart, clashes, closesInstantLoop, hasInstantLoop, looseCards, onceRun, onceRunId } from '../../shared/workflows.js';
import { beginPath, beginTimes, holdPath, leadingWait, nextLines, passOver, pathNow, placesAhead, releasePath, takeLines, timesFromEnd, waitForEnd } from '../../shared/workflow-run.js';
import { endingVideo, sceneVideos, slideVideos } from '../../shared/workflow-videos.js';
import type { SceneLayer, StudioSource } from '../../shared/production.js';
import { isTimerRun, timerAfter, withTimerAfter } from '../../shared/timers.js';
import type { TimerStep } from '../../shared/timers.js';
import type { WorkflowCard, WorkflowFlow, WorkflowWhen } from '../../shared/workflows.js';
import { WorkflowInputSchema } from '../src/workflow-schema.js';

const show = (id: string, outputId: string | null = null): WorkflowCard => ({ id, kind: 'show', shows: { type: 'scene', sceneId: id }, outputId, x: 0, y: 0 });
const start: WorkflowCard = { id: 'start', kind: 'start', x: 0, y: 0 }, music: WorkflowCard = { id: 'music', kind: 'music', does: 'fade-out', x: 0, y: 0 };
/** `a > b @ 10` : after ten seconds. Lines are called after their two cards. */
function flow(cards: WorkflowCard[], ...lines: string[]): WorkflowFlow {
  return { cards: [start, ...cards], lines: lines.map(text => {
    const [, from, to, when] = /^(\w+) > (\w+) @ (\w+)$/.exec(text)!;
    return { id: `${from}-${to}`, from, to, when: (/^\d+$/.test(when) ? Number(when) * 1000 : when) as WorkflowWhen };
  }) };
}
const ids = (cards: { id: string }[]) => cards.map(card => card.id).join(' ');

test('cards that share a moment come together, and of two on one screen the last one comes', () => {
  const service = flow([show('video'), show('stage', 'stage'), music, show('welcome'), show('late')], 'start > video @ now', 'start > stage @ now', 'start > music @ now', 'video > welcome @ end', 'video > late @ end');
  const { path, cards } = beginPath(service, 'start', 0);
  assert.equal(ids(cards), 'video stage music'); assert.deepEqual(path.on, { program: 'video', stage: 'stage' });
  assert.deepEqual([...clashes(service)], ['welcome', 'late']);
  assert.equal(ids(takeLines(path, service, nextLines(path, service), 0)), 'late'); assert.deepEqual(path.waits, []);
  // Different moments are no clash, and neither are different screens. One that comes over two cards is.
  assert.equal(clashes(flow([show('a'), show('b')], 'start > a @ 10', 'start > b @ 20')).size, 0);
  assert.deepEqual([...clashes(flow([show('a'), music, show('b')], 'start > a @ now', 'start > music @ now', 'music > b @ now'))].sort(), ['a', 'b']);
});

test('a loop needs something to wait for', () => {
  const round = flow([show('a'), show('b')], 'start > a @ now', 'a > b @ now');
  assert.equal(closesInstantLoop(round, { from: 'b', to: 'a' }), true); assert.equal(closesInstantLoop(round, { from: 'start', to: 'b' }), false); assert.equal(hasInstantLoop(round), false);
  const input = (when: WorkflowWhen) => ({ name: 'Loop', cards: round.cards, lines: [...round.lines, { id: 'back', from: 'b', to: 'a', when }] });
  assert.match(WorkflowInputSchema.safeParse(input('now')).error!.issues[0].message, /needs a time or a Next/); assert.ok(WorkflowInputSchema.safeParse(input(5000)).success);
  // It goes round for as long as it is let.
  const { path } = beginPath(input(5000), 'start', 0);
  assert.deepEqual(path.on, { program: 'b' });
  for (let turn = 0; turn < 3; turn++) { assert.equal(path.waits.length, 1); assert.equal(ids(takeLines(path, input(5000), ['back'], 0)), 'b', 'both change Program at once, so the last one'); }
  const slow = flow([show('a'), show('b')], 'start > a @ now', 'a > b @ 5', 'b > a @ 5'), turning = beginPath(slow, 'start', 0).path;
  assert.equal(ids(takeLines(turning, slow, ['a-b'], 5000)), 'b'); assert.equal(ids(takeLines(turning, slow, ['b-a'], 10000)), 'a'); assert.equal(turning.waits[0].at, 15000);
});

test('a card’s other times go on when it led to what replaced it, and end when something else did', () => {
  const service = flow([show('one'), show('two'), show('stage', 'stage'), show('other')], 'start > one @ now', 'one > two @ 10', 'one > stage @ 60', 'one > other @ next');
  const { path } = beginPath(service, 'start', 0); takeLines(path, service, ['one-two'], 10000);
  assert.deepEqual(path.waits.map(wait => [wait.line, wait.at]), [['one-stage', 60000]], 'its Next is over, its time is not');
  assert.equal(ids(takeLines(path, service, ['one-stage'], 60000)), 'stage');
  // Two lines run side by side. The slide show stops when the other one takes its screen.
  const beside = flow([show('a'), show('b'), show('stage', 'stage'), show('end')], 'start > a @ now', 'a > b @ 5', 'b > a @ 5', 'start > stage @ now', 'stage > end @ 12');
  const both = beginPath(beside, 'start', 0).path; takeLines(both, beside, ['a-b'], 5000); takeLines(both, beside, ['b-a'], 10000); takeLines(both, beside, ['stage-end'], 12000);
  assert.deepEqual(both.waits, []); assert.deepEqual(both.on, { program: 'end', stage: 'stage' });
  // Whoever presses Next has also skipped the time to the same screen.
  const skip = flow([show('one'), show('two'), show('three'), show('stage', 'stage')], 'start > one @ now', 'one > two @ next', 'one > three @ 30', 'one > stage @ 40'), by = beginPath(skip, 'start', 0).path;
  takeLines(by, skip, nextLines(by, skip), 2000, true); assert.deepEqual(by.waits.map(wait => wait.line), ['one-stage']);
});

test('the times of a card begin when its video has ended', () => {
  const service = flow([show('film'), show('welcome'), show('stage', 'stage')], 'start > film @ now', 'film > welcome @ 30', 'film > stage @ 5'), { path } = beginPath(service, 'start', 0);
  assert.equal(timesFromEnd(service, 'film', true), true); assert.equal(timesFromEnd(service, 'film', false), false); assert.equal(timesFromEnd(flow([show('a'), show('b'), show('c')], 'a > b @ end', 'a > c @ 5'), 'a', false), true, 'something else waits for its end, so it ends');
  waitForEnd(path, 'film'); assert.deepEqual(path.waits, [{ card: 'film', line: 'film-welcome', kind: 'end', at: null, total: null, then: 30000 }, { card: 'film', line: 'film-stage', kind: 'end', at: null, total: null, then: 5000 }]);
  assert.deepEqual(nextLines(path, service), ['film-welcome'], 'Program leads'); assert.deepEqual(passOver(path, service, 'film'), ['film-welcome', 'film-stage']); path.on.program = 'film';
  // Next to the welcome takes the video away. The stage gets its five seconds from there.
  takeLines(path, service, ['film-welcome'], 8000, true); assert.deepEqual(path.waits, [{ card: 'film', line: 'film-stage', kind: 'after', at: 13000, total: 5000 }]);
  // Known in advance, the end is where it was said to be, unless it comes sooner.
  for (const [said, now, at] of [[48000, 18100, 48000], [48000, 9000, 39000], [null, 9000, 39000]] as const) {
    const { path } = beginPath(flow([show('film'), show('welcome')], 'start > film @ now', 'film > welcome @ 30'), 'start', 0); waitForEnd(path, 'film'); path.waits[0].at = said; beginTimes(path, 'film', now); assert.equal(path.waits[0].at, at);
  }
});

test('what a picture ends with, by what is saved', () => {
  const slide = (type: string, background?: object) => endingVideo(slideVideos({ type, background })), video = (patch: object = {}) => ({ kind: 'video', src: 'media/a.mp4', ...patch });
  assert.deepEqual([slide('video', video({ loop: false })), slide('text', video({ loop: false })), slide('video', video()), slide('video', video({ loop: true })), slide('image', { kind: 'image', src: 'a.png' }), slide('text')], ['own', 'behind', null, null, null, null]);
  assert.equal(endingVideo(slideVideos(undefined)), null);
  const sources: Record<string, unknown> = { film: { kind: 'video', url: 'a.mp4', loop: false }, clouds: { kind: 'video', url: 'b.mp4', loop: true }, stopped: { kind: 'video', url: 'a.mp4', loop: false, playback: { paused: true, restart: 0 } }, camera: { kind: 'camera', loop: false }, slides: { kind: 'channel', channelId: 'deck' } };
  const layer = (sourceId?: string, patch: object = {}) => ({ sourceId, visible: true, ...patch }) as SceneLayer, moving = (loop: boolean) => layer(undefined, { mediaBackground: { kind: 'video', url: 'c.mp4', loop } });
  const scene = (layers: SceneLayer[], item?: Parameters<typeof slideVideos>[0]) => endingVideo(sceneVideos(layers, id => sources[id] as StudioSource | undefined, () => item));
  assert.equal(scene([layer('camera'), layer('film')]), 'own'); assert.equal(scene([layer('film', { visible: false })]), null); assert.equal(scene([layer('gone')]), null);
  assert.equal(scene([layer('clouds'), layer('film')]), 'own', 'over moving clouds the film counts'); assert.equal(scene([layer('clouds'), moving(false)]), null, 'and a film on Loop is still the film');
  assert.equal(scene([moving(false)]), 'behind'); assert.equal(scene([moving(true)]), null); assert.equal(scene([layer('stopped')]), null, 'nobody knows when someone lets it go on');
  assert.equal(scene([layer('slides')], { type: 'video', background: video({ loop: false }) }), 'own'); assert.equal(scene([layer('slides')]), null);
});

test('Next takes what waits for it, or else what would come first on Program', () => {
  const service = flow([show('video'), show('welcome'), show('stage', 'stage'), show('note', 'stage')], 'start > video @ now', 'video > welcome @ end', 'start > stage @ now', 'stage > note @ 3');
  const { path } = beginPath(service, 'start', 0);
  assert.equal(leadingWait(path, service)!.line, 'video-welcome', 'Program leads, though the stage comes sooner');
  const early = beginPath(flow([show('video'), show('welcome'), show('ready', 'stage')], 'start > video @ now', 'video > welcome @ end', 'video > ready @ 90'), 'start', 0).path;
  assert.equal(leadingWait(early, flow([show('video'), show('welcome'), show('ready', 'stage')], 'start > video @ now', 'video > welcome @ end', 'video > ready @ 90'))!.line, 'video-welcome', 'also before the video has said how long it is');
  assert.deepEqual(pathNow(path, service), { card: 'video', wait: path.waits.find(wait => wait.card === 'video'), next: ['welcome'], byHand: false });
  const asks = flow([show('a'), show('b'), show('c', 'stage')], 'start > a @ now', 'a > b @ 5', 'a > c @ next'), asked = beginPath(asks, 'start', 0).path;
  assert.deepEqual(nextLines(asked, asks), ['a-c']); assert.equal(pathNow(asked, asks).byHand, true); assert.equal(pathNow(asked, asks).wait!.line, 'a-b', 'the time is what is counted down');
  assert.deepEqual(nextLines(beginPath(flow([show('a')], 'start > a @ now'), 'start', 0).path, asks), []);
});

test('only the screens that it still needs are its business', () => {
  const service = flow([show('video'), show('welcome'), show('stage', 'stage'), show('foyer', 'foyer'), show('thanks', 'stage')], 'start > video @ now', 'start > foyer @ now', 'video > welcome @ end', 'welcome > thanks @ next');
  const { path } = beginPath(service, 'start', 0);
  assert.deepEqual([...placesAhead(path, service)].sort(), ['program', 'stage'], 'the foyer has what it needs');
  takeLines(path, service, ['video-welcome'], 0); assert.deepEqual([...placesAhead(path, service)].sort(), ['program', 'stage']);
  takeLines(path, service, ['welcome-thanks'], 0); assert.deepEqual([...placesAhead(path, service)], []);
});

test('times stand still in a pause, and what can’t be shown is passed over', () => {
  const service = flow([show('a'), show('b'), show('c'), show('d')], 'start > a @ now', 'a > b @ 10', 'a > c @ next', 'b > d @ end');
  const { path } = beginPath(service, 'start', 0); holdPath(path, 4000);
  assert.deepEqual([path.waits[0].at, path.waits[0].left], [null, 6000]); releasePath(path, 100000); assert.equal(path.waits[0].at, 106000); assert.ok(!('left' in path.waits[0]));
  assert.deepEqual(passOver(path, service, 'a'), ['a-b'], 'Next still waits for someone'); assert.deepEqual(path.on, {});
});

test('what the canvas marks: cards that nothing leads to, and a start that leads nowhere', () => {
  const loose = flow([show('a'), show('b'), show('c')], 'start > a @ now', 'b > c @ now');
  assert.deepEqual([...looseCards(loose)], ['b']); assert.equal(canStart(loose), true); assert.equal(canStart(flow([show('a')])), false);
});

test('a saved workflow is one that can run', () => {
  const good = flow([show('a'), music], 'start > a @ now', 'a > music @ 5'), parse = (patch: object) => WorkflowInputSchema.safeParse({ name: ' Opening ', ...good, ...patch });
  assert.equal(parse({}).data!.name, 'Opening');
  for (const [patch, reason] of [[{ name: ' ' }, /./], [{ cards: good.cards.slice(1), lines: [] }, /one start/], [{ cards: [...good.cards, { ...start, id: 'again' }] }, /one start/],
    [{ cards: [...good.cards, show('a')] }, /own id/], [{ lines: [{ id: 'x', from: 'a', to: 'gone', when: 'now' }] }, /from one card to another/], [{ lines: [{ id: 'x', from: 'a', to: 'start', when: 'now' }] }, /from one card to another/],
    [{ lines: [{ id: 'x', from: 'a', to: 'a', when: 5000 }] }, /from one card to another/], [{ lines: [{ id: 'x', from: 'music', to: 'a', when: 'end' }] }, /Only a video/], [{ lines: [{ id: 'x', from: 'a', to: 'music', when: 10 }] }, /./],
    [{ cards: [...good.cards, show('follow-program')] }, /follow itself/]] as const) assert.match(parse(patch).error?.issues[0].message ?? 'accepted', reason, JSON.stringify(patch));
  assert.ok(parse({ cards: [...good.cards, show('follow-program', 'stage')] }).success);
});

test('a showing that plays once is marked in its id, like a timer’s', () => {
  const id = onceRunId('1234', 61234.4);
  assert.deepEqual(onceRun(id), { fromMs: 61234 }); assert.ok(isTimerRun(id)); assert.match(id, /^[a-zA-Z0-9_-]{1,80}$/);
  for (const other of ['timer_1234', '1234', 'timer_once_x_1', undefined, null]) assert.equal(onceRun(other), null);
  assert.deepEqual(onceRun(onceRunId('1', -5)), { fromMs: 0 });
});

test('a timer keeps the workflow it starts where an older Lumen can’t trip over it', () => {
  const steps: TimerStep[] = [{ id: 'a', type: 'scene', sceneId: 'welcome', outputId: null }, { id: 'w', type: 'wait', seconds: 5 }, { id: 'workflow', type: 'workflow', workflowId: 'opening', outputId: null }];
  const saved = withTimerAfter({ actionsEnabled: false, actions: [] }, { enabled: true, when: 'always', steps });
  assert.deepEqual(saved, { actionsEnabled: false, actions: [{ id: 'a', type: 'scene', sceneId: 'welcome' }, { id: 'w', type: 'wait', seconds: 5 }], after: { enabled: true, when: 'always', outputs: {}, workflow: 'opening' } });
  assert.deepEqual(timerAfter(saved), { enabled: true, when: 'always', steps, acts: true });
  const without = withTimerAfter(saved, { ...timerAfter(saved), steps: steps.slice(0, 1) }); assert.equal(without.actionsEnabled, true); assert.ok(!('workflow' in without.after!));
});
