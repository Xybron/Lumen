import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VideoShowings, leadingVideos } from '../../frontend/src/lib/studio/video-showings.js';
import type { ProgramVideo } from '../../frontend/src/lib/studio/program-videos.js';

function film(patch: Partial<ProgramVideo> = {}, duration = 10) {
  const element = { ended: false, seeking: false, paused: false, currentTime: 0, duration, readyState: 4, loop: !!patch.loop };
  let plays = 0;
  const video: ProgramVideo = { element, loop: false, entered: true, paused: false, underWay: false, play: () => { plays++; element.ended = false; }, pause: () => {}, ...patch };
  return { element, video, get plays() { return plays; }, to(seconds: number) { element.currentTime = seconds; element.ended = seconds >= duration && !element.loop; } };
}
const none = { onProgram: new Set<ProgramVideo['element']>(), leaving: new Set<ProgramVideo['element']>() };
const on = (videos: ProgramVideo[] | null, run = 'a', place = 'program') => new Map([[place, { run, videos }]]);

test('a film’s own end counts, not that of moving clouds behind it', () => {
  const main = film().video, clouds = film({ loop: true }).video, behind = film({ backdrop: true }).video, round = film({ backdrop: true, loop: true }).video;
  assert.deepEqual(leadingVideos([clouds, main, behind]), [main]);
  assert.deepEqual(leadingVideos([behind, clouds]), [clouds], 'a film on Loop is still the film');
  assert.deepEqual(leadingVideos([round, behind]), [behind]); assert.deepEqual(leadingVideos([round]), [round]); assert.deepEqual(leadingVideos([]), []);
});

test('it says where a film is, and tells at once when it has ended', () => {
  const showings = new VideoShowings(), main = film({ loop: true }), picture = on([main.video]);
  assert.equal(showings.status(), undefined, 'nothing to say while no workflow waits');
  assert.equal(showings.update(picture, 0, none), false);
  assert.deepEqual(showings.status(), { program: { run: 'a', state: 'playing', atMs: 0, leftMs: 10_000 } });
  assert.equal(main.element.loop, false, 'it plays once, whatever its Loop says'); assert.ok(showings.has(main.element));
  main.to(4.0004); assert.equal(showings.update(picture, 4000, none), false);
  assert.deepEqual(showings.status(), { program: { run: 'a', state: 'playing', atMs: 4000, leftMs: 6000 } });
  main.to(10); assert.equal(showings.update(picture, 10_000, none), true);
  assert.deepEqual(showings.status(), { program: { run: 'a', state: 'ended', atMs: 10_000, leftMs: 0 } });
  assert.equal(showings.update(picture, 10_033, none), false, 'told once'); assert.equal(showings.status()!.program.state, 'ended');
});

test('then it goes round again, once nobody sees its last picture any more', () => {
  const showings = new VideoShowings(), main = film({ loop: true });
  showings.update(on([main.video]), 0, none); main.to(10); showings.update(on([main.video]), 10_000, none);
  showings.update(new Map(), 10_033, { ...none, leaving: new Set([main.element]) });
  assert.equal(main.element.loop, true); assert.equal(main.plays, 0, 'it still fades out'); assert.equal(showings.status(), undefined);
  showings.update(new Map(), 11_000, none); assert.equal(main.plays, 1); showings.update(new Map(), 11_033, none); assert.equal(main.plays, 1);
  const single = film(); showings.update(on([single.video]), 0, none); single.to(10); showings.update(on([single.video]), 10_000, none); showings.update(new Map(), 10_033, none);
  assert.equal(single.plays, 0, 'one without Loop stays at its end');
});

test('of several films the last one to end counts', () => {
  const showings = new VideoShowings(), short = film({}, 4), long = film({}, 10), picture = on([short.video, long.video]);
  showings.update(picture, 0, none); assert.equal(showings.status()!.program.leftMs, 10_000);
  short.to(4); long.to(4); assert.equal(showings.update(picture, 4000, none), false); assert.equal(showings.status()!.program.state, 'playing');
  long.to(10); assert.equal(showings.update(picture, 10_000, none), true); assert.equal(showings.status()!.program.state, 'ended');
});

test('it says why a film stands still: loading, stopped by someone, or waiting for its entrance', () => {
  const showings = new VideoShowings(), main = film(), state = (now: number, patch: Partial<ProgramVideo> = {}) => { showings.update(on([{ ...main.video, ...patch }]), now, none); return showings.status()!.program.state; };
  assert.equal(state(0), 'playing'); assert.equal(state(1499), 'playing', 'a hiccup is nothing'); assert.equal(state(1500), 'loading');
  main.to(.1); assert.equal(state(1533), 'playing'); assert.equal(state(1566, { paused: true }), 'paused'); assert.equal(state(1600, { entered: false }), 'loading');
  showings.update(on(null), 1633, none); assert.equal(showings.status()!.program.state, 'loading', 'its slide is still on the way');
});

test('a film that can’t be played is told at once, but not for one stumble at its start', () => {
  const showings = new VideoShowings(), main = film(), broken = on([{ ...main.video, failed: true }]);
  assert.equal(showings.update(broken, 0, none), false); assert.equal(showings.status()!.program.state, 'loading');
  assert.equal(showings.update(on([main.video]), 300, none), false); assert.equal(showings.status()!.program.state, 'playing');
  assert.equal(showings.update(broken, 400, none), false); assert.equal(showings.update(broken, 1100, none), true); assert.equal(showings.status()!.program.state, 'error');
  const other = new VideoShowings(), good = film();
  other.update(on([{ ...main.video, failed: true }, good.video]), 0, none); good.to(10); other.update(on([{ ...main.video, failed: true }, good.video]), 10_000, none);
  assert.equal(other.status()!.program.state, 'ended', 'the one beside it plays, so its end counts');
});

test('a picture without a film is told after three seconds', () => {
  const showings = new VideoShowings();
  showings.update(on([]), 0, none); showings.update(on([]), 2999, none); assert.equal(showings.status()!.program.state, 'loading');
  showings.update(on([]), 3000, none); assert.equal(showings.status()!.program.state, 'none');
});

test('each showing is a new one, and each screen has its own', () => {
  const showings = new VideoShowings(), main = film(), stage = film();
  showings.update(on([main.video]), 0, none); main.to(10); showings.update(on([main.video]), 10_000, none);
  main.to(0); showings.update(new Map([...on([main.video], 'b'), ...on([stage.video], 'c', 'stage')]), 10_033, none);
  assert.deepEqual(showings.status(), { program: { run: 'b', state: 'playing', atMs: 0, leftMs: 10_000 }, stage: { run: 'c', state: 'playing', atMs: 0, leftMs: 10_000 } });
});

test('a film that Program keeps going round stays that way, and has ended for a screen when it begins again', () => {
  const showings = new VideoShowings(), main = film({ loop: true }), shared = { onProgram: new Set([main.element]), leaving: new Set<ProgramVideo['element']>() }, picture = on([main.video], 'a', 'stage');
  main.to(7); showings.update(picture, 0, shared); assert.equal(main.element.loop, true); assert.equal(showings.has(main.element), false);
  main.to(9.9); showings.update(picture, 2900, shared); main.to(.05); assert.equal(showings.update(picture, 3050, shared), true); assert.equal(showings.status()!.stage.state, 'ended');
  const both = new VideoShowings(); both.update(new Map([...on([main.video]), ...picture]), 0, shared); assert.equal(main.element.loop, false, 'Program’s own showing decides');
});
