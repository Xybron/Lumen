import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProgramVideos, type ProgramVideo } from '../../frontend/src/lib/studio/program-videos.js';

/** A player that records what is done to it. A rewind lasts until arrive() is called. */
function player(currentTime = 0, ended = false) {
  const log: string[] = [];
  let time = currentTime;
  const element = {
    ended, seeking: false, paused: false, duration: 8, readyState: 4, loop: false,
    get currentTime() { return time; },
    set currentTime(value: number) { time = value; element.ended = false; element.seeking = true; log.push(`to ${value}`); },
  };
  const video = (patch: Partial<ProgramVideo> = {}): ProgramVideo => ({ element, loop: false, entered: true, paused: false, underWay: false,
    play: () => { element.paused = false; log.push('play'); }, pause: () => { element.paused = true; log.push('pause'); }, ...patch });
  return { log, video, element, arrive: () => { element.seeking = false; }, runTo: (seconds: number, over = false) => { time = seconds; element.ended = over; } };
}

test('a film that ran on unseen goes back to its beginning, and Program waits for the picture', () => {
  const videos = new ProgramVideos(), film = player(8, true);
  assert.equal(videos.update([film.video()], 0), false, 'it still shows its last frame');
  assert.deepEqual(film.log, ['to 0', 'play']);
  assert.equal(videos.update([film.video()], 16), false);
  film.arrive();
  assert.equal(videos.update([film.video()], 33), true);
  film.runTo(8, true);
  assert.equal(videos.update([film.video()], 9000), true);
  assert.equal(film.log.length, 2, 'on Program it plays once and stays at its end');
});

test('a film that has not begun needs nothing', () => {
  const videos = new ProgramVideos(), film = player();
  assert.equal(videos.update([film.video()], 0), true);
  assert.deepEqual(film.log, []);
});

test('each time counts: off Program and back starts it again, finished or not', () => {
  const videos = new ProgramVideos(), film = player();
  videos.update([film.video()], 0); film.runTo(3); videos.update([], 100);
  videos.update([film.video()], 200); film.arrive(); assert.deepEqual(film.log, ['to 0', 'play']);
  film.runTo(8, true); videos.update([], 300); videos.update([film.video()], 400);
  assert.deepEqual(film.log, ['to 0', 'play', 'to 0', 'play']);
});

test('Loop, a pause and sound that is already heard keep the place', () => {
  for (const patch of [{ loop: true }, { paused: true }, { underWay: true }]) {
    const film = player(3); assert.equal(new ProgramVideos().update([film.video(patch)], 0), true);
    assert.deepEqual(film.log, [], JSON.stringify(patch));
  }
  const over = player(8, true); new ProgramVideos().update([over.video({ underWay: true })], 0);
  assert.deepEqual(over.log, ['to 0', 'play'], 'a finished film is no longer under way');
  const paused = player(8, true); new ProgramVideos().update([paused.video({ paused: true })], 0);
  assert.deepEqual(paused.log, [], 'a paused one is the operator’s');
});

test('what changes on Program moves nothing: switching Loop off, a pause, blanking', () => {
  const videos = new ProgramVideos(), film = player(3);
  videos.update([film.video({ loop: true })], 0); videos.update([film.video()], 16); videos.update([film.video({ paused: true })], 33);
  videos.update([film.video({ entered: false })], 50); videos.update([film.video()], 66);
  assert.deepEqual(film.log, []);
});

test('unseen behind a later entrance or a blanked picture, it stands at its beginning and starts when it shows', () => {
  const videos = new ProgramVideos(), film = player(3), hidden = film.video({ entered: false });
  assert.equal(videos.update([hidden], 0), true, 'unseen, so Program need not wait'); assert.deepEqual(film.log, ['to 0', 'pause']);
  film.arrive(); videos.update([hidden], 16); assert.equal(film.log.length, 2);
  videos.update([film.video()], 500); videos.update([film.video()], 516);
  assert.deepEqual(film.log, ['to 0', 'pause', 'play']);
});

test('gone before its entrance, it is not left standing still', () => {
  const videos = new ProgramVideos(), film = player(3);
  videos.update([film.video({ entered: false })], 0); videos.update([], 100); videos.update([], 116);
  assert.deepEqual(film.log, ['to 0', 'pause', 'play']);
});

test('a film in two layers is one film: it has entered with the first of them', () => {
  const videos = new ProgramVideos(), film = player(3);
  videos.update([film.video({ entered: false }), film.video(), film.video({ entered: false })], 0);
  assert.deepEqual(film.log, ['to 0', 'play']);
  film.arrive(); videos.update([film.video({ entered: false })], 16);
  assert.equal(film.log.length, 2, 'and stays so when only a later layer is left');
});

test('a rewind that never arrives holds Program for half a second at most', () => {
  const videos = new ProgramVideos(), stuck = player(8, true), quick = player(8, true);
  assert.equal(videos.update([stuck.video(), quick.video()], 1000), false); quick.arrive();
  assert.equal(videos.update([stuck.video(), quick.video()], 1500), false);
  assert.equal(videos.update([stuck.video(), quick.video()], 1501), true);
  assert.equal(videos.update([stuck.video(), quick.video()], 1520), true);
});

test('shown again by a timer, a film that has played out starts anew, and one that still plays goes on', () => {
  const videos = new ProgramVideos(), film = player();
  videos.update([film.video()], 0); film.runTo(3); videos.update([film.video({ again: true })], 100); assert.deepEqual(film.log, []);
  film.runTo(8, true); videos.update([film.video()], 200); assert.deepEqual(film.log, [], 'a Take leaves it at its end');
  assert.equal(videos.update([film.video(), film.video({ again: true })], 300), false); assert.deepEqual(film.log, ['to 0', 'play']);
  for (const patch of [{ loop: true }, { paused: true }]) {
    const other = player(8, true); videos.update([other.video(patch)], 400); videos.update([other.video({ ...patch, again: true })], 416); assert.deepEqual(other.log, [], JSON.stringify(patch));
  }
});

test('for a workflow a film plays from its beginning whatever its Loop and its sound say, once for each showing', () => {
  const videos = new ProgramVideos(), film = player(5), first = { run: 'timer_once_0_a', fromMs: 0 };
  videos.update([film.video({ loop: true })], 0); assert.deepEqual(film.log, [], 'on Loop it goes on where it is');
  assert.equal(videos.update([film.video({ loop: true, underWay: true, once: first })], 100), false); assert.deepEqual(film.log, ['to 0', 'play']);
  film.arrive(); film.runTo(8, true);
  assert.equal(videos.update([film.video({ loop: true, once: first, again: true })], 8100), true); assert.equal(film.log.length, 2, 'it stays at its end');
  videos.update([film.video({ loop: true, once: { run: 'timer_once_0_b', fromMs: 0 } })], 9000); assert.equal(film.log.length, 4, 'and the next showing starts it again');
  const stopped = player(5); new ProgramVideos().update([stopped.video({ paused: true, once: first })], 0); assert.deepEqual(stopped.log, [], 'a pause stays the operator’s');
});

test('after a break in a workflow the film goes on where it was, never quite at its end', () => {
  const film = player(), late = player(), beyond = player(), here = player(3.02);
  new ProgramVideos().update([film.video({ once: { run: 'a', fromMs: 3000 } })], 0); assert.deepEqual(film.log, ['to 3', 'play']);
  new ProgramVideos().update([late.video({ once: { run: 'a', fromMs: 8000 } })], 0); assert.deepEqual(late.log, ['to 7.7', 'play']);
  beyond.element.duration = NaN; new ProgramVideos().update([beyond.video({ once: { run: 'a', fromMs: 8000 } })], 0); assert.deepEqual(beyond.log, ['to 8', 'play'], 'its length is not known yet');
  assert.equal(new ProgramVideos().update([here.video({ once: { run: 'a', fromMs: 3000 } })], 0), true); assert.deepEqual(here.log, [], 'it is there already');
});

test('the picture before it stays until a workflow’s film has its first picture, two seconds at most', () => {
  const videos = new ProgramVideos(), film = player(), once = { run: 'a', fromMs: 0 }; film.element.readyState = 0;
  assert.equal(videos.update([film.video({ once })], 0), false); assert.deepEqual(film.log, ['play']);
  assert.equal(videos.update([film.video({ once })], 1900), false); film.element.readyState = 2; assert.equal(videos.update([film.video({ once })], 1933), true);
  const stuck = player(), other = new ProgramVideos(); stuck.element.readyState = 0; other.update([stuck.video({ once })], 0);
  assert.equal(other.update([stuck.video({ once })], 2000), false); assert.equal(other.update([stuck.video({ once })], 2001), true);
  const usual = player(); usual.element.readyState = 0; assert.equal(new ProgramVideos().update([usual.video()], 0), true, 'a Take by hand never waits for that');
});

/** Program, and the screens with a scene of their own. */
function pair() { const program = new ProgramVideos(); return { program, screens: new ProgramVideos(program) }; }

test('a film starts when it comes to a screen, and a second screen joins it where it is', () => {
  const { screens } = pair(), film = player(8, true);
  assert.equal(screens.update([film.video()], 0), false); assert.ok(screens.returning(film.element)); assert.deepEqual(film.log, ['to 0', 'play']);
  film.arrive(); film.runTo(3); assert.equal(screens.update([film.video(), film.video()], 3000), true); assert.equal(film.log.length, 2);
  screens.update([film.video()], 3100); screens.update([], 3200); screens.update([film.video()], 3300);
  assert.deepEqual(film.log, ['to 0', 'play', 'to 0', 'play'], 'off all screens and back, it starts again');
});

test('a screen never moves what is on Program, not even for a timer', () => {
  const { program, screens } = pair(), film = player(), hidden = film.video({ entered: false });
  program.update([film.video()], 0); film.runTo(8, true);
  screens.update([film.video()], 16); screens.update([film.video({ again: true })], 33); screens.update([hidden], 50); screens.update([film.video()], 66); screens.update([], 83);
  assert.deepEqual(film.log, []);
  screens.update([film.video()], 100); program.update([], 116); screens.update([film.video()], 116); assert.deepEqual(film.log, [], 'nor when it leaves Program');
  program.update([film.video()], 200); assert.deepEqual(film.log, ['to 0', 'play'], 'Program starts it whatever the screens show');
});

test('a screen that gets a film just as Program sends it back waits for the picture too', () => {
  const { program, screens } = pair(), film = player(8, true);
  assert.equal(program.update([film.video()], 0), false); assert.equal(screens.update([film.video()], 0), false); assert.ok(screens.returning(film.element));
  film.arrive(); assert.equal(screens.update([film.video()], 16), true); assert.deepEqual(film.log, ['to 0', 'play']);
});

test('waiting for its entrance on a screen, a film plays as soon as Program shows it, and stands still where Program has it waiting', () => {
  const { program, screens } = pair(), film = player(3), hidden = film.video({ entered: false });
  screens.update([hidden], 0); film.arrive(); assert.deepEqual(film.log, ['to 0', 'pause']);
  program.update([film.video()], 16); assert.deepEqual(film.log, ['to 0', 'pause', 'play']);
  screens.update([film.video()], 33); screens.update([], 50); assert.equal(film.log.length, 3, 'from here on Program decides');
  const late = player(3), unseen = late.video({ entered: false });
  screens.update([unseen], 100); late.arrive(); program.update([unseen], 116); screens.update([late.video()], 133);
  assert.deepEqual(late.log, ['to 0', 'pause', 'pause']); program.update([late.video()], 150); assert.equal(late.log.at(-1), 'play');
});
