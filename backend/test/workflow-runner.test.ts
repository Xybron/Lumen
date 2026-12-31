import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { placeOf } from '../../shared/workflows.js';
import type { VideoShowing, Workflow, WorkflowCard, WorkflowWhen } from '../../shared/workflows.js';

// The station's own files stay away from the repository's data folder.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-workflow-data-');
const { WorkflowRunner } = await import('../src/workflow-runner.js');
const { ProductionError } = await import('../src/production-store.js');

const show = (id: string, outputId: string | null = null): WorkflowCard => ({ id, kind: 'show', shows: { type: 'scene', sceneId: id }, outputId, x: 0, y: 0 });
const start: WorkflowCard = { id: 'start', kind: 'start', x: 0, y: 0 }, music: WorkflowCard = { id: 'music', kind: 'music', does: 'fade-out', x: 0, y: 0 };
function workflow(cards: WorkflowCard[], ...lines: string[]): Workflow {
  return { id: 'opening', rev: 1, name: 'Opening', cards: [start, ...cards], lines: lines.map(text => {
    const [, from, to, when] = /^(\w+) > (\w+) @ (\w+)$/.exec(text)!;
    return { id: `${from}-${to}`, from, to, when: (/^\d+$/.test(when) ? Number(when) * 1000 : when) as WorkflowWhen };
  }) };
}
/** A station with a clock, screens and videos that the test moves by hand. */
async function station(t: { after(fn: () => Promise<void>): void }, flow: Workflow) {
  const file = path.join(await testTempDir('lumen-workflow-'), 'workflow-run.json');
  let now = Date.parse('2026-12-31T23:50:00Z'), count = 0, news = 0, engine = true;
  const screens = new Map<string, { token: string; run: string | null; shows: string }>(), film: Record<string, VideoShowing> = {}, broken = new Set<string>(), done: string[] = [];
  const at = (place: string) => screens.get(place) ?? { token: 'before', run: null, shows: '' };
  const change = (place: string, shows: string) => { const run = `showing${++count}`; screens.set(place, { token: `token${count}`, run, shows }); };
  const open = async () => {
    const runner = new WorkflowRunner(file, { place: at, fadeMusic: () => { done.push('music'); }, changed: () => { news++; }, now: () => now, videos: () => engine ? { at: now, showings: film } : null,
      show: async (card, expected, fromMs) => {
        const place = placeOf(card)!; assert.equal(at(place).token, expected, 'it only touches what it knows');
        if (broken.has(card.id)) throw new ProductionError(404, 'Its scene was deleted.');
        change(place, card.id); done.push(card.id + (fromMs === null ? '' : `:${fromMs}`)); return at(place).token;
      } });
    await runner.init(); return runner;
  };
  let runner = await open();
  t.after(async () => { mock.restoreAll(); await runner.close(); await fs.rm(path.dirname(file), { recursive: true, force: true }); });
  const run = () => runner.snapshot(), says = (place: string, state: VideoShowing['state'], atMs = 0, leftMs: number | null = null) => { film[place] = { run: at(place).run!, state, atMs, leftMs }; };
  return { file, film, broken, says, run,
    /** What it has done since this was last asked. */
    done: () => done.splice(0).join(' '), seen: (place = 'program') => at(place).shows, change, news: () => news,
    start: (from?: { card?: string; timer?: string }) => runner.start(flow, Object.fromEntries(flow.cards.map(card => [card.id, card.id.toUpperCase()])), from),
    /** Time passes, and the station looks. */
    later: async (seconds: number) => { now += seconds * 1000; await runner.tick(); }, sleep: (seconds: number) => { now += seconds * 1000; }, tick: () => runner.tick(),
    engine: (on: boolean) => { engine = on; },
    next: (step = run()!.step) => runner.command({ type: 'next', run: run()!.id, step }), press: (type: 'pause' | 'continue' | 'stop', id = run()!.id) => runner.command({ type, run: id }),
    /** Lumen is closed, or crashes, and opens again. */
    reopen: async (seconds: number, crash = false) => { if (!crash) await runner.close(); now += seconds * 1000; runner = await open(); } };
}
const SERVICE = () => workflow([show('video'), show('stage', 'stage'), music, show('welcome'), show('ready', 'stage')],
  'start > video @ now', 'start > stage @ now', 'start > music @ now', 'video > welcome @ end', 'video > ready @ 90');

test('a church video, then the welcome, with the stage beside it', async t => {
  const s = await station(t, SERVICE()); await s.start({ timer: 'countdown' });
  assert.equal(s.done(), 'video:0 stage music', 'the video plays once, because its end is waited for');
  assert.equal(s.run()!.timer, 'countdown'); assert.equal(s.run()!.names.video, 'VIDEO');
  await s.tick(); assert.deepEqual(s.run()!.still, { program: 'loading' });
  s.says('program', 'playing', 0, 80000); await s.tick();
  const wait = () => s.run()!.path.waits.find(wait => wait.kind === 'end');
  assert.deepEqual(s.run()!.still, {}); const end = wait()!.at!; assert.equal(wait()!.total, 80000);
  // Reports come early or late. The countdown doesn't tremble with them.
  const heard = s.news(); s.says('program', 'playing', 9900, 70100); await s.later(10); assert.equal(wait()!.at, end); assert.equal(s.news(), heard);
  s.says('program', 'playing', 10000, 70000); await s.later(10); assert.equal(wait()!.at, end + 10000, 'it stood still for a while');
  s.says('program', 'ended', 80000, 0); await s.later(1); assert.equal(s.done(), 'welcome'); assert.equal(s.run()!.state, 'running', 'the stage has something to come');
  await s.later(68); assert.equal(s.done(), ''); await s.later(1); assert.equal(s.done(), 'ready');
  assert.equal(s.run()!.state, 'done'); assert.equal(s.seen(), 'welcome'); await s.later(19); assert.ok(s.run()); await s.later(1); assert.equal(s.run(), null);
});

test('Next takes the coming card early, once, whoever presses it', async t => {
  const s = await station(t, workflow([show('one'), show('two'), show('three')], 'start > one @ now', 'one > two @ 30', 'two > three @ next')); await s.start(); s.done();
  const { step } = s.run()!; await s.next(); assert.equal(s.done(), 'two');
  await assert.rejects(s.next(step), /moved on just now/, 'two people press at the same time'); assert.equal(s.done(), '');
  await s.later(3600); assert.equal(s.done(), '', 'it waits as long as it takes'); await s.next(); assert.equal(s.done(), 'three');
  await assert.rejects(s.next(), /already ended/); await s.press('stop'); assert.equal(s.run(), null); await assert.rejects(s.press('stop', 'gone'), /already stopped/);
});

test('whoever changes a screen that it needs has the word', async t => {
  const s = await station(t, SERVICE()); await s.start(); s.done();
  s.says('program', 'playing', 30000, 50000); await s.later(30); s.change('program', 'mine'); await s.later(5);
  assert.equal(s.run()!.state, 'paused'); assert.deepEqual(s.run()!.why, { kind: 'changed', places: ['program'] }); assert.equal(s.seen(), 'mine'); assert.equal(s.done(), '');
  await s.later(600); assert.equal(s.done(), '', 'the times stand still too');
  await s.press('continue'); assert.equal(s.done(), 'video:30000', 'the video goes on where it was'); assert.equal(s.run()!.state, 'running');
  s.says('program', 'ended'); await s.later(1); assert.equal(s.done(), 'welcome'); await s.later(54); assert.equal(s.done(), 'ready', 'and so do the times');
  // The welcome stays, so Program is nobody's any more. The stage was the last thing it needed.
  await s.start(); s.done(); s.says('program', 'ended'); await s.later(1); s.done(); s.change('program', 'mine'); await s.later(1); assert.equal(s.run()!.state, 'running'); assert.equal(s.seen(), 'mine');
  s.change('stage', 'mine'); await s.later(1); assert.deepEqual(s.run()!.why, { kind: 'changed', places: ['stage'] });
  await s.press('continue'); assert.equal(s.done(), '', 'nothing on the stage is waited for, so it stays until its next card'); await s.later(86); assert.equal(s.done(), ''); await s.later(1); assert.equal(s.done(), 'ready');
});

test('Next after a change goes on with the next card, and leaves nothing waiting for a picture that is gone', async t => {
  const s = await station(t, SERVICE()); await s.start(); s.done(); s.says('program', 'playing', 5000, 75000); await s.later(1);
  s.change('program', 'mine'); await s.later(1); await s.next(); assert.equal(s.done(), 'welcome'); assert.equal(s.run()!.state, 'running');
  // Next that leads to another screen brings the video back to Program, because its end is still waited for.
  const both = await station(t, workflow([show('video'), show('note', 'stage'), show('welcome')], 'start > video @ now', 'video > note @ next', 'video > welcome @ end')); await both.start(); both.done();
  both.says('program', 'playing', 7000, 9000); await both.later(1); both.change('program', 'mine'); await both.later(1); await both.next(); assert.equal(both.done(), 'video:7000 note');
  both.says('program', 'ended'); await both.later(1); assert.equal(both.done(), 'welcome');
});

test('a change in the same moment as its own is no failure', async t => {
  const s = await station(t, workflow([show('one'), show('two')], 'start > one @ now', 'one > two @ 10')); await s.start(); s.done();
  s.change('program', 'mine'); await s.later(10); assert.equal(s.run()!.state, 'paused'); assert.equal(s.run()!.passed, null); assert.equal(s.seen(), 'mine');
  await s.press('continue'); assert.equal(s.done(), 'one'); await s.later(1); assert.equal(s.done(), 'two', 'its time was up');
});

test('Pause holds the workflow, not the picture', async t => {
  const s = await station(t, SERVICE()); await s.start(); s.done(); s.says('program', 'playing', 0, 80000); await s.later(10); await s.press('pause');
  assert.equal(s.run()!.why, null); s.says('program', 'ended', 80000, 0); await s.later(200); assert.equal(s.done(), '');
  await s.press('continue'); assert.equal(s.done(), ''); await s.tick(); assert.equal(s.done(), 'welcome', 'the video had ended'); await s.later(79); assert.equal(s.done(), ''); await s.later(1); assert.equal(s.done(), 'ready');
  // Whatever is pressed twice counts once.
  await s.start(); await s.press('pause'); const { step } = s.run()!; await s.press('pause'); assert.equal(s.run()!.step, step); await s.press('continue'); await s.press('continue'); assert.equal(s.run()!.state, 'running');
});

test('what can’t be shown is passed over, and nobody sees a black screen', async t => {
  const s = await station(t, SERVICE()); s.broken.add('video'); await s.start();
  assert.equal(s.done(), 'stage music welcome ready', 'what was to follow it comes now'); assert.deepEqual(s.run()!.passed, { card: 'video', message: 'Its scene was deleted.' });
  s.broken.clear(); await s.start(); s.done(); s.says('program', 'error'); await s.later(1); assert.equal(s.done(), 'welcome ready'); assert.match(s.run()!.passed!.message, /could not be played/);
  await s.start(); s.done(); s.says('program', 'loading'); await s.later(1); await s.later(19); assert.equal(s.done(), ''); await s.later(2); assert.equal(s.done(), 'welcome ready'); assert.match(s.run()!.passed!.message, /did not start/);
  // Without an engine nobody can say anything about the video, so it waits.
  await s.start(); s.done(); s.engine(false); await s.later(60); assert.deepEqual(s.run()!.still, { program: 'engine' }); assert.equal(s.done(), ''); s.engine(true); s.says('program', 'paused', 3000, 5000); await s.tick(); assert.deepEqual(s.run()!.still, { program: 'paused' });
  assert.equal(s.run()!.path.waits.find(wait => wait.kind === 'end')!.at, null, 'nobody knows when a paused video ends');
});

test('a scene without a video gets ten seconds', async t => {
  const s = await station(t, workflow([show('scene'), show('welcome')], 'start > scene @ now', 'scene > welcome @ end')); await s.start(); s.done();
  s.says('program', 'none'); await s.tick(); assert.match(s.run()!.passed!.message, /no video/); await s.later(9); assert.equal(s.done(), ''); await s.later(1); assert.equal(s.done(), 'welcome'); assert.equal(s.run()!.passed, null);
});

test('a loop goes on until someone stops it, and one of broken cards doesn’t flicker', async t => {
  const s = await station(t, workflow([show('a'), show('b')], 'start > a @ now', 'a > b @ 5', 'b > a @ 5')); await s.start(); s.done();
  for (let turn = 0; turn < 20; turn++) await s.later(5); assert.equal(s.done(), Array(10).fill('b a').join(' ')); assert.equal(s.run()!.state, 'running');
  // One broken card is skipped each time round.
  s.broken.add('a'); await s.later(5); assert.equal(s.done(), 'b'); await s.later(5); assert.equal(s.done(), 'b'); await s.later(5); assert.equal(s.done(), 'b'); assert.equal(s.run()!.state, 'running');
  s.broken.add('b'); await s.later(5); assert.equal(s.done(), ''); assert.equal(s.run()!.state, 'paused'); assert.deepEqual(s.run()!.why, { kind: 'stuck' });
  await s.press('continue'); assert.equal(s.run()!.state, 'paused', 'still broken'); s.broken.clear(); await s.press('continue'); assert.match(s.done(), /^[ab]$/); assert.equal(s.run()!.state, 'running'); assert.equal(s.run()!.passed, null);
});

test('after a restart nothing switches until someone continues', async t => {
  for (const crash of [false, true]) {
    const s = await station(t, SERVICE()); await s.start(); s.done(); s.says('program', 'playing', 0, 80000); await s.later(20); await s.later(11);
    await s.reopen(120, crash); assert.equal(s.run()!.state, 'paused'); assert.deepEqual(s.run()!.why, { kind: 'restart' });
    s.says('program', 'ended'); await s.later(300); assert.equal(s.done(), '');
    await s.press('continue'); await s.tick(); assert.equal(s.done(), 'welcome'); await s.later(58); assert.equal(s.done(), ''); await s.later(3); assert.equal(s.done(), 'ready', 'the time goes on where it was');
  }
  // Someone had paused it, so it still is. A finished run, or one from this morning, is over.
  const s = await station(t, SERVICE()); await s.start(); await s.press('pause'); await s.reopen(10); assert.equal(s.run()!.why, null); assert.equal(s.run()!.state, 'paused');
  await s.reopen(3601); assert.equal(s.run(), null);
  await fs.writeFile(s.file, '{"version":1,"savedAt":'); await s.reopen(0, true); assert.equal(s.run(), null, 'a damaged file ends the run, nothing else');
});

test('Lumen that was closed while switching shows what was meant to be there', async t => {
  const s = await station(t, SERVICE()); await s.start(); s.done(); const saved = JSON.parse(await fs.readFile(s.file, 'utf8'));
  await fs.writeFile(s.file, JSON.stringify({ ...saved, held: { ...saved.held, todo: ['stage', 'music'] } })); await s.reopen(5, true);
  await s.press('continue'); assert.equal(s.done(), 'stage music');
});

test('nothing takes people by surprise after the computer slept', async t => {
  const s = await station(t, workflow([show('one'), show('two')], 'start > one @ now', 'one > two @ 10')); await s.start(); s.done();
  await s.later(300); assert.equal(s.done(), ''); assert.deepEqual(s.run()!.why, { kind: 'late' }); await s.press('continue'); await s.tick(); assert.equal(s.done(), 'two');
  await s.start(); s.done(); await s.later(8); await s.later(6); assert.equal(s.done(), 'two', 'a busy moment is no sleep');
});

test('it can begin at any card, and a new run ends the other one', async t => {
  const s = await station(t, SERVICE()); await s.start(); s.done(); const first = s.run()!.id; await s.start({ card: 'welcome' }); assert.equal(s.done(), 'welcome');
  assert.notEqual(s.run()!.id, first); assert.equal(s.run()!.state, 'done'); await assert.rejects(s.press('pause', first), /already stopped/); assert.equal(s.seen('stage'), 'stage', 'the other screens keep what they show');
});

test('a disk that fails never holds a service up', async t => {
  const s = await station(t, SERVICE()), told = mock.method(console, 'error', () => {}); await s.start(); s.done();
  mock.method(fs, 'open', async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC', syscall: 'write' }); });
  s.says('program', 'ended'); await s.later(1); assert.equal(s.done(), 'welcome'); await s.later(89); assert.equal(s.done(), 'ready'); assert.equal(told.mock.callCount(), 1, 'said once');
});
