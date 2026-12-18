import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LayerTracking, ProductionState, SceneLayer } from '../../shared/production.js';
import { CommandSchema, initialProduction, LayerSchema } from '../src/production-schema.js';
import { ProductionStore } from '../src/production-store.js';
import { SpeakerLock } from '../../frontend/src/lib/studio/speaker-tracking/speaker-lock.js';
import { rendererHeartbeatSchema } from '../src/renderer-heartbeat-schema.js';
import { layerPixelBox, resolveMediaDrawRect } from '../../frontend/src/lib/studio/layer-crop.js';
import { EYE_LINE, FOLLOW_TUNING, followSpeed, layerVisibleWindow, trackedMediaFrame } from '../../frontend/src/lib/studio/speaker-tracking/framing.js';
import { HOLD_AFTER_LOSS_MS, VirtualCamera } from '../../frontend/src/lib/studio/speaker-tracking/virtual-camera.js';
import { detailFrame, estimateShift, type DetailFrame } from '../../frontend/src/lib/studio/speaker-tracking/motion-estimator.js';
import { observePose, selectSubject, type PosePoint, type SubjectObservation } from '../../frontend/src/lib/studio/speaker-tracking/subject.js';
import { detectionCrop, fromCrop, SEARCH_SWEEP } from '../../frontend/src/lib/studio/speaker-tracking/speaker-tracker.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

function cameraLayer(patch: Partial<SceneLayer> = {}): SceneLayer {
  // The "Camera Portrait + Scripture" split: a 787 × 929 portrait frame.
  return {
    id: 'cam', name: 'Camera', kind: 'source', sourceId: 'camera_main', visible: true, locked: false,
    x: 3.5, y: 7, width: 41, height: 86, opacity: 1, fit: 'cover', text: '', color: '#ffffff',
    background: '#00000000', fontSize: 48, fontWeight: 500, align: 'center', radius: 22, ...patch,
  };
}

/** Where a point of the camera picture lands on the 1920 × 1080 canvas. */
function landed(layer: SceneLayer, point: { x: number; y: number }, view: { x: number; y: number; weight: number }) {
  const box = layerPixelBox(layer);
  const frame = trackedMediaFrame(layer, box, 1920, 1080, view);
  const rect = resolveMediaDrawRect(layer, box, 1920, 1080, frame);
  return { x: rect.x + point.x * rect.w, y: rect.y + point.y * rect.h, box, frame };
}

test('a tracked layer puts the speaker at the centre of its portrait frame', () => {
  const layer = cameraLayer();
  for (const x of [0.3, 0.5, 0.62]) {
    const { x: px, box } = landed(layer, { x, y: 0.3 }, { x, y: 0.3, weight: 1 });
    assert.ok(Math.abs(px - (box.x + box.w / 2)) < 0.01, `speaker at ${x} is centred`);
  }
  // Near the picture's edge the media must still cover the frame: it clamps.
  const edge = landed(layer, { x: 0.05, y: 0.3 }, { x: 0.05, y: 0.3, weight: 1 });
  assert.equal(edge.frame.x, 0);
  assert.ok(edge.x < edge.box.x + edge.box.w / 2);
});

test('vertical tracking needs zoom and places the eye line at headroom', () => {
  const flat = landed(cameraLayer(), { x: 0.5, y: 0.2 }, { x: 0.5, y: 0.2, weight: 1 });
  assert.equal(flat.frame.y, 0.5, 'a frame as tall as the picture keeps its saved vertical focus');
  const zoomed = cameraLayer({ mediaFrame: { x: 0.5, y: 0.5, zoom: 1.5 } });
  const eye = landed(zoomed, { x: 0.5, y: 0.4 }, { x: 0.5, y: 0.4, weight: 1 });
  assert.ok(Math.abs(eye.y - (eye.box.y + eye.box.h * EYE_LINE)) < 0.01);
  assert.equal(eye.frame.zoom, 1.5, 'tracking never changes the operator zoom');
});

test('tracking weight blends from the saved framing and ignores letterboxed layers', () => {
  const layer = cameraLayer({ mediaFrame: { x: 0.2, y: 0.5, zoom: 1 } });
  const box = layerPixelBox(layer);
  assert.equal(trackedMediaFrame(layer, box, 1920, 1080, { x: 0.7, y: 0.4, weight: 0 }).x, 0.2);
  const half = trackedMediaFrame(layer, box, 1920, 1080, { x: 0.7, y: 0.4, weight: 0.5 }).x;
  const full = trackedMediaFrame(layer, box, 1920, 1080, { x: 0.7, y: 0.4, weight: 1 }).x;
  assert.ok(Math.abs(half - (0.2 + full) / 2) < 1e-9);
  const fit = cameraLayer({ fit: 'contain', mediaFrame: { x: 0.3, y: 0.5, zoom: 1 } });
  assert.equal(trackedMediaFrame(fit, layerPixelBox(fit), 1920, 1080, { x: 0.9, y: 0.4, weight: 1 }).x, 0.3);
  const full169 = cameraLayer({ x: 0, y: 0, width: 100, height: 100 });
  assert.equal(layerVisibleWindow(full169, layerPixelBox(full169), 1920, 1080), null, 'a full 16:9 frame has no room to pan');
  const portrait = layerVisibleWindow(cameraLayer(), layerPixelBox(cameraLayer()), 1920, 1080)!;
  assert.ok(portrait.w > 0.45 && portrait.w < 0.5 && portrait.h === 1);
});

const window = { w: 0.48, h: 1 };
function run(camera: VirtualCamera, from: number, to: number, target: { x: number; y: number } | null, each?: (view: ReturnType<VirtualCamera['step']>, now: number) => void) {
  let view: ReturnType<VirtualCamera['step']> = null;
  for (let now = from; now <= to; now += 1000 / 30) { camera.setTarget(target, now); view = camera.step(now, window); each?.(view, now); }
  return view;
}

test('the virtual camera eases in, ignores small drift and recentres larger moves without overshoot', () => {
  const camera = new VirtualCamera(FOLLOW_TUNING.normal);
  const engaged = run(camera, 0, 700, { x: 0.5, y: 0.4 })!;
  assert.equal(engaged.weight, 1);
  assert.equal(engaged.x, 0.5);
  // Drift inside the dead zone (10% of a 0.48 window) does not move the frame.
  const drift = run(camera, 733, 2000, { x: 0.53, y: 0.4 })!;
  assert.equal(drift.x, 0.5);
  // A walk beyond it starts a pan that settles on the speaker.
  let previous = drift.x, maxStep = 0;
  const settled = run(camera, 2033, 6000, { x: 0.7, y: 0.4 }, view => {
    assert.ok(view!.x <= 0.7 + 1e-6, 'no overshoot');
    maxStep = Math.max(maxStep, Math.abs(view!.x - previous)); previous = view!.x;
  })!;
  assert.ok(Math.abs(settled.x - 0.7) < 0.01);
  assert.ok(maxStep <= FOLLOW_TUNING.normal.maxSpeed * window.w / 30 + 1e-6, 'pan speed is limited');
});

test('camera-operator pans move the frame immediately, then loss holds and releases', () => {
  const camera = new VirtualCamera(FOLLOW_TUNING.normal);
  run(camera, 0, 700, { x: 0.5, y: 0.4 });
  // The operator pans right: the scene and the speaker move left in the picture.
  camera.shift(-0.08, 0);
  const panned = run(camera, 733, 760, { x: 0.42, y: 0.4 })!;
  assert.ok(Math.abs(panned.x - 0.42) < 1e-9, 'the frame moved with the scene, not through the spring');
  const lostAt = 800;
  const held = run(camera, lostAt, lostAt + HOLD_AFTER_LOSS_MS - 100, null)!;
  assert.equal(held.weight, 1, 'framing holds while the speaker is briefly lost');
  const released = run(camera, lostAt + HOLD_AFTER_LOSS_MS, lostAt + HOLD_AFTER_LOSS_MS + 1500, null);
  assert.equal(released, null, 'then eases back to the saved framing');
});

/** A brisk walk (0.3 picture widths a second, faster than Normal's comfortable pan), then a stop. */
function walkThenStop(camera: VirtualCamera, withPace: boolean) {
  let lag = 0, overshoot = 0, view: ReturnType<VirtualCamera['step']> = null;
  for (let now = 0; now <= 6000; now += 1000 / 30) {
    const t = now / 1000, walking = t >= 1 && t < 2.2, x = t < 1 ? 0.3 : walking ? 0.3 + 0.3 * (t - 1) : 0.66;
    camera.setTarget({ x, y: 0.4 }, now, withPace ? { x: walking ? 0.3 : 0, y: 0 } : undefined);
    view = camera.step(now, window);
    if (walking && t >= 1.6) lag = Math.max(lag, x - view!.x);
    if (!walking && t >= 2.2) overshoot = Math.max(overshoot, view!.x - 0.66);
  }
  return { lag, overshoot, rest: view!.x - 0.66 };
}

test('the frame keeps pace with a walking speaker, then stops with them instead of hunting', () => {
  const paced = walkThenStop(new VirtualCamera(FOLLOW_TUNING.normal), true);
  assert.ok(paced.lag < 0.05, `trails the walk by ${paced.lag.toFixed(3)} of the picture`);
  assert.ok(paced.overshoot < 0.025, `overshoots the stop by ${paced.overshoot.toFixed(3)}`);
  assert.ok(Math.abs(paced.rest) < FOLLOW_TUNING.normal.startZone * window.w, 'and settles inside the dead zone');
  // Chasing positions alone, the frame falls most of half a window behind.
  assert.ok(walkThenStop(new VirtualCamera(FOLLOW_TUNING.normal), false).lag > 0.15);
});

test('a camera copied for another follow speed carries on from the same framing', () => {
  const normal = new VirtualCamera(FOLLOW_TUNING.normal);
  run(normal, 0, 700, { x: 0.5, y: 0.4 });
  const before = run(normal, 733, 1500, { x: 0.7, y: 0.4 })!;
  assert.ok(before.x > 0.5 && before.x < 0.69, 'mid-pan');
  const quick = normal.copy(FOLLOW_TUNING.quick);
  quick.setTarget({ x: 0.7, y: 0.4 }, 1533);
  const after = quick.step(1533, window)!;
  assert.equal(after.weight, before.weight);
  assert.ok(Math.abs(after.x - before.x) < 0.02, 'one frame of motion, not a jump');
  const settled = run(quick, 1566, 3000, { x: 0.7, y: 0.4 })!, still = run(normal, 1533, 3000, { x: 0.7, y: 0.4 })!;
  assert.ok(Math.abs(settled.x - 0.7) <= Math.abs(still.x - 0.7) + 1e-6, 'and then follows at its own speed');
});

const atRest = { x: 0, y: 0 };
function sighting(x: number, y = 0.3, size = 0.06) {
  return { x, y, size, facing: 1, box: { x0: x - size, y0: y - 0.08, x1: x + size, y1: 1 } };
}

test("a walking speaker's pace is learned, so the frame aims where they are now", () => {
  const lock = new SpeakerLock(sighting(0.3), atRest, 0);
  for (let at = 100; at <= 800; at += 100) lock.observe(sighting(0.3 + 0.3 * at / 1000), atRest, at);
  assert.ok(Math.abs(lock.speed - 0.3) < 0.01);
  // 140 ms after the last capture, that sighting is 0.042 behind the speaker; the prediction is not.
  const truth = 0.3 + 0.3 * 0.94;
  assert.ok(Math.abs(lock.predict(atRest, 940).x - truth) < 0.003);
  // A speaker unseen for seconds is not flung across the stage at their last pace.
  assert.ok(lock.predict(atRest, 4000).x < 0.54 + 0.3 * 0.36);
  for (let miss = 0; miss < 4; miss++) lock.miss();
  assert.ok(Math.abs(lock.speed) < 0.05, 'and each missed detection trusts that pace less');
});

test('a jump no walk explains moves the lock without flinging the frame after it', () => {
  // A whip pan the motion estimate missed: the speaker appears a fifth of the picture away.
  const lock = new SpeakerLock(sighting(0.5), atRest, 0);
  lock.observe(sighting(0.5), atRest, 100);
  lock.observe(sighting(0.7), atRest, 200);
  assert.equal(lock.speed, 0);
  assert.ok(Math.abs(lock.predict(atRest, 400).x - 0.7) < 1e-9);
});

test('swaying on the spot is not walking, and the operator panning the camera is not the speaker moving', () => {
  const sway = new SpeakerLock(sighting(0.5), atRest, 0);
  for (let at = 100; at <= 6000; at += 100) {
    sway.observe(sighting(0.5 + 0.01 * Math.sin(2 * Math.PI * at / 2000)), atRest, at);
    assert.ok(Math.abs(sway.speed) < 0.001, `a sway leads the frame at ${sway.speed}`);
  }
  // The operator pans right at a fifth of the picture a second while the speaker stands still.
  const pan = new SpeakerLock(sighting(0.5), atRest, 0);
  for (let at = 100; at <= 1500; at += 100) {
    const offset = { x: -0.2 * at / 1000, y: 0 };
    pan.observe(sighting(0.5 + offset.x), offset, at);
  }
  assert.equal(pan.speed, 0);
  assert.ok(Math.abs(pan.predict({ x: -0.32, y: 0 }, 1600).x - 0.18) < 1e-9);
});

test('while the speaker goes unseen the match gate widens across the stage, never down to the seats', () => {
  const lock = new SpeakerLock(sighting(0.5, 0.3, 0.03), atRest, 0);
  const gate = lock.gate(100), unseen = lock.gate(900);
  assert.ok(Math.abs(gate.x - 0.048) < 1e-9 && gate.y === gate.x);
  assert.ok(Math.abs(unseen.x - (gate.x + 0.12)) < 1e-9 && unseen.y === gate.y);
  const aside = sighting(0.6, 0.3, 0.03), below = sighting(0.5, 0.36, 0.03);
  assert.equal(lock.match([aside], atRest, 100), null, 'a tenth of a second later, a step aside is someone else');
  assert.equal(lock.match([aside], atRest, 900), aside, 'after most of a second unseen, it can be the speaker');
  assert.equal(lock.match([below], atRest, 900), null, 'the seated heads below never are');
});

test('speaker tracking changes apply live to Program and pinned copies; inspector saves reach only the pinned copy', async t => {
  const dir = await testTempDir('lumen-tracking-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const state = initialProduction();
  state.sources.push({ id: 'camera_main', name: 'Camera', kind: 'camera', loop: false, audio: { volume: 1, muted: false, mode: 'follow', delayMs: 0 } });
  const scene = state.scenes[0];
  scene.layers.push(cameraLayer());
  state.program = structuredClone(scene);
  state.outputs[0] = { ...state.outputs[0], mode: 'scene', scene: structuredClone(scene), sceneRunId: 'pinned' };
  await fs.writeFile(path.join(dir, 'production.json'), JSON.stringify(state));
  const store = new ProductionStore(dir);
  await store.init();
  const apply = (tracking: LayerTracking | null) => store.command(store.get().revision, { type: 'set-layer-tracking', sceneId: scene.id, layerId: 'cam', tracking });
  const copies = (value: ProductionState) => [value.scenes.find(item => item.id === scene.id), value.program, value.outputs[0].scene]
    .map(item => item?.layers.find(layer => layer.id === 'cam')?.tracking);

  let next = await apply({ enabled: true, follow: 'quick' });
  assert.deepEqual(copies(next), Array(3).fill({ enabled: true, follow: 'quick' }));
  // An inspector save edits the scene. Program changes only by command; the
  // pinned screen updates as you edit, from the saved scene, never the client copy.
  const draft = structuredClone(next);
  draft.program!.layers.find(layer => layer.id === 'cam')!.tracking = { enabled: false };
  draft.outputs[0].scene!.layers.find(layer => layer.id === 'cam')!.tracking = { enabled: false };
  draft.scenes[0].layers.find(layer => layer.id === 'cam')!.tracking = { enabled: true };
  next = await store.save(draft);
  assert.deepEqual(copies(next), [{ enabled: true }, { enabled: true, follow: 'quick' }, { enabled: true }]);
  next = await apply(null);
  assert.deepEqual(copies(next), [undefined, undefined, undefined]);

  const locked = structuredClone(next);
  locked.scenes[0].layers.find(layer => layer.id === 'cam')!.locked = true;
  await store.save(locked);
  await assert.rejects(apply({ enabled: true }), /Unlock this layer/);
  assert.equal(CommandSchema.safeParse({ type: 'set-layer-tracking', sceneId: scene.id, layerId: 'cam', tracking: { enabled: true, follow: 'fast' } }).success, false);
});

// Smooth procedural texture, sampled at sub-pixel offsets.
function lattice(seed: number) {
  const values = new Float32Array(64 * 64);
  let state = seed;
  for (let i = 0; i < values.length; i++) { state = (state * 1664525 + 1013904223) >>> 0; values[i] = state / 2 ** 32 * 255; }
  return (x: number, y: number) => {
    const fx = Math.floor(x), fy = Math.floor(y), tx = x - fx, ty = y - fy;
    const at = (ix: number, iy: number) => values[((iy & 63) * 64) + (ix & 63)];
    return (at(fx, fy) * (1 - tx) + at(fx + 1, fy) * tx) * (1 - ty) + (at(fx, fy + 1) * (1 - tx) + at(fx + 1, fy + 1) * tx) * ty;
  };
}
function frame(texture: (x: number, y: number) => number, dx: number, dy: number, patch?: { x0: number; x1: number; dx: number; texture: (x: number, y: number) => number }, gain = 1, bias = 0): DetailFrame {
  const width = 128, height = 72, luma = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inPatch = patch && x >= patch.x0 + patch.dx && x < patch.x1 + patch.dx;
      const value = inPatch ? patch.texture((x - patch.dx) / 2.5, y / 2.5) : texture((x - dx) / 2.5 + 7, (y - dy) / 2.5 + 3);
      luma[y * width + x] = value * gain + bias;
    }
  }
  return detailFrame(luma, width, height);
}

test('camera motion is measured to a fraction of a pixel and holds still when nothing moves', () => {
  const texture = lattice(7), base = frame(texture, 0, 0);
  for (const [dx, dy] of [[3.4, -1.2], [-7.6, 2.5], [12.3, 0], [0.6, 0.4]]) {
    const estimate = estimateShift(base, frame(texture, dx, dy))!;
    assert.ok(estimate, `pan ${dx},${dy} is measured`);
    assert.ok(Math.abs(estimate.dx * 128 - dx) < 0.3, `dx ${estimate.dx * 128} ≈ ${dx}`);
    assert.ok(Math.abs(estimate.dy * 72 - dy) < 0.3, `dy ${estimate.dy * 72} ≈ ${dy}`);
  }
  const still = estimateShift(base, frame(texture, 0, 0))!;
  assert.deepEqual([still.dx, still.dy], [0, 0]);
  const exposure = estimateShift(base, frame(texture, 0, 0, undefined, 1.3, 18))!;
  assert.deepEqual([exposure.dx, exposure.dy], [0, 0], 'an exposure change is not motion');
});

test('the speaker region is left out, and unmatchable pictures report no estimate', () => {
  const background = lattice(11), person = lattice(23);
  const before = frame(background, 0, 0, { x0: 50, x1: 80, dx: 0, texture: person });
  // The camera is still while the speaker walks 6 px to the right.
  const after = frame(background, 0, 0, { x0: 50, x1: 80, dx: 6, texture: person });
  const estimate = estimateShift(before, after, { x0: 46 / 128, y0: 0, x1: 90 / 128, y1: 1 })!;
  assert.deepEqual([estimate.dx, estimate.dy], [0, 0]);
  const flat = detailFrame(new Float32Array(128 * 72).fill(90), 128, 72);
  assert.equal(estimateShift(flat, flat), null, 'a flat picture has nothing to match');
  assert.equal(estimateShift(frame(lattice(3), 0, 0), frame(lattice(99), 0, 0)), null, 'a hard cut is not a pan');
});

function pose(head: { x: number; y: number }, shoulders: number, visibility = 0.9, face = visibility): PosePoint[] {
  const points: PosePoint[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const set = (index: number, x: number, y: number, seen = visibility) => { points[index] = { x, y, visibility: seen }; };
  set(0, head.x, head.y + 0.02, face); set(2, head.x - 0.01, head.y, face); set(5, head.x + 0.01, head.y, face);
  set(7, head.x - 0.02, head.y + 0.01); set(8, head.x + 0.02, head.y + 0.01);
  set(11, head.x - shoulders / 2 + 0.01, head.y + 0.15); set(12, head.x + shoulders / 2 + 0.01, head.y + 0.15);
  return points;
}

test('the framing point follows the head, steadied by the shoulders', () => {
  const observed = observePose(pose({ x: 0.4, y: 0.3 }, 0.1), 16 / 9)!;
  assert.ok(Math.abs(observed.x - (0.4 * 0.6 + 0.41 * 0.4)) < 0.005);
  assert.ok(Math.abs(observed.y - 0.3) < 1e-9, 'eye line');
  assert.ok(observed.box.x0 < 0.35 && observed.box.x1 > 0.46 && observed.box.y1 === 1);
  assert.equal(observePose(pose({ x: 0.4, y: 0.3 }, 0.1, 0.1), 16 / 9), null, 'nothing confidently seen');
});

test('the lock stays on the same person; acquiring prefers the largest central one', () => {
  const speaker = observePose(pose({ x: 0.45, y: 0.3 }, 0.12), 16 / 9)!;
  const interpreter = observePose(pose({ x: 0.75, y: 0.32 }, 0.14), 16 / 9)!;
  const passerBy = observePose(pose({ x: 0.08, y: 0.4 }, 0.06), 16 / 9)!;
  // The back of a congregant's head near the lens: big, low in the shot, no face.
  const congregant = observePose(pose({ x: 0.52, y: 0.78 }, 0.3, 0.9, 0.05), 16 / 9)!;
  assert.equal(selectSubject([interpreter, congregant, speaker, passerBy], null), speaker);
  // Another just inside the eligible band, which the detector rated as facing the camera.
  const frontRow = observePose(pose({ x: 0.4, y: 0.68 }, 0.22), 16 / 9)!;
  const distantPreacher = observePose(pose({ x: 0.3, y: 0.31 }, 0.05), 16 / 9)!;
  assert.equal(selectSubject([frontRow, distantPreacher], null), distantPreacher);
  assert.equal(selectSubject([congregant], null), null, 'nobody suitable: keep searching');
  const predicted: SubjectObservation = { ...speaker, x: 0.47 };
  assert.equal(selectSubject([interpreter, speaker], predicted), speaker);
  assert.equal(selectSubject([interpreter], predicted), null, 'a different person is not adopted silently');
  // A distant preacher's lock does not slide onto the seated head just below them...
  const smallPreacher: SubjectObservation = { ...speaker, x: 0.54, y: 0.31, size: 0.02 };
  assert.equal(selectSubject([{ ...speaker, x: 0.57, y: 0.42, size: 0.04 }], smallPreacher), null);
  // ...but follows them a step along the stage.
  const stepped: SubjectObservation = { ...smallPreacher, x: 0.57 };
  assert.equal(selectSubject([stepped], smallPreacher), stepped);
});

test('acquiring passes over the camera operator cut off by the side of the shot', () => {
  // Beside the lens: large, eyes level with the stage, shoulder out of frame.
  const operator = observePose(pose({ x: 0.9, y: 0.3 }, 0.3), 16 / 9)!;
  const distantPreacher = observePose(pose({ x: 0.3, y: 0.31 }, 0.05), 16 / 9)!;
  assert.equal(operator.box.x1, 1);
  assert.equal(selectSubject([operator, distantPreacher], null), distantPreacher);
  assert.equal(selectSubject([operator], null), null, 'a missed preacher does not hand the frame to the operator');
  // A centred close-up is cut off on both sides and is still the speaker.
  const closeUp = observePose(pose({ x: 0.5, y: 0.35 }, 0.7), 16 / 9)!;
  assert.equal(selectSubject([closeUp], null), closeUp);
});

test('in a wide shot, the standing speaker outranks the nearer seated heads in front of them', () => {
  const preacher = observePose(pose({ x: 0.44, y: 0.22 }, 0.03), 16 / 9)!;
  // Backs of heads the detector rated as faces, bigger because nearer the lens.
  const seated = observePose(pose({ x: 0.47, y: 0.41 }, 0.12), 16 / 9)!;
  const seatedBehind = observePose(pose({ x: 0.51, y: 0.38 }, 0.08), 16 / 9)!;
  assert.equal(selectSubject([seated, seatedBehind, preacher], null), preacher);
  // A musician standing on the stage, off to the side.
  const keyboardist = observePose(pose({ x: 0.63, y: 0.29 }, 0.03), 16 / 9)!;
  assert.equal(selectSubject([keyboardist, preacher], null), preacher);
});

test('searching sweeps squares across the shot and its upper band, then follows the speaker', () => {
  assert.deepEqual(detectionCrop(1920, 1080, null, 0), { x: 420, y: 0, size: 1080 });
  assert.deepEqual(detectionCrop(1920, 1080, null, 1), { x: 636, y: 0, size: 648 }, 'a stage-height square in the upper band');
  assert.deepEqual(detectionCrop(1920, 1080, null, 2), { x: 0, y: 0, size: 1080 });
  assert.deepEqual(detectionCrop(1920, 1080, null, 4), { x: 840, y: 0, size: 1080 });
  assert.deepEqual(detectionCrop(1920, 1080, null, SEARCH_SWEEP.length), detectionCrop(1920, 1080, null, 0), 'the sweep repeats');
  // Together the sweep covers the whole width of the shot.
  const covered = new Set<number>();
  SEARCH_SWEEP.forEach((_, index) => { const crop = detectionCrop(1920, 1080, null, index); for (let x = Math.floor(crop.x); x < crop.x + crop.size; x++) covered.add(x); });
  assert.equal(covered.size, 1920);
  const distant = detectionCrop(1920, 1080, { x: 0.5, y: 0.35, size: 0.03 }, 0);
  assert.equal(distant.size, 0.03 * 1920 * 4, 'a distant speaker gets a close crop');
  assert.ok(distant.y + distant.size < 1080 * 0.6, 'which stops at the chest, above the front rows');
  // A preacher in a wide shot of the whole room: their face must stay large in the detector's input.
  assert.equal(detectionCrop(1280, 720, { x: 0.45, y: 0.23, size: 0.025 }, 0).size, 128);
  assert.equal(detectionCrop(1280, 720, { x: 0.45, y: 0.23, size: 0.025 }, 0, true).size, 256, 'the fallback only doubles it');
  assert.equal(detectionCrop(1280, 720, { x: 0.45, y: 0.23, size: 0.001 }, 0).size, 720 * 0.15, 'never a pinhole');
  const following = detectionCrop(1920, 1080, { x: 0.3, y: 0.5, size: 0.08 }, 0);
  assert.equal(following.size, 0.08 * 1920 * 4, 'sized to the speaker\'s build');
  assert.equal(following.x, 0.3 * 1920 - following.size / 2, 'centred on the speaker');
  assert.equal(following.y + following.size / 2, 0.5 * 1080, 'centred on the eye line');
  assert.equal(detectionCrop(1920, 1080, { x: 0.3, y: 0.3, size: 0.3 }, 0).size, 1080 * 0.75, 'a close-up is capped; the wide fallback covers more');
  const wide = detectionCrop(1920, 1080, { x: 0.3, y: 0.3, size: 0.1 }, 0, true);
  assert.deepEqual(wide, { x: 0.3 * 1920 - 540, y: 0, size: 1080 }, 'a full-height fallback around the speaker');
  const edge = detectionCrop(1920, 1080, { x: 0.95, y: 0.3, size: 0.1 }, 0);
  assert.equal(edge.x + edge.size, 1920, 'the crop stays inside the picture');
  const [point] = fromCrop([{ x: 0.5, y: 0.25, visibility: 1 }], { x: 420, y: 0, size: 1080 }, 1920, 1080);
  assert.deepEqual(point, { x: 0.5, y: 0.25, visibility: 1 });
});

test('tracking settings and renderer status are validated', () => {
  const layer = cameraLayer({ tracking: { enabled: true, follow: 'quick' } });
  assert.equal(LayerSchema.safeParse(layer).success, true);
  assert.equal(LayerSchema.safeParse({ ...layer, tracking: { enabled: true, follow: 'instant' } }).success, false);
  assert.equal(LayerSchema.safeParse({ ...layer, tracking: { enabled: true, live: { x: 0.5 } } }).success, false, 'live framing is never saved');
  assert.equal(followSpeed(undefined), 'normal');
  const heartbeat = { fps: 30, levels: {}, sources: {}, sourceErrors: {} };
  assert.equal(rendererHeartbeatSchema.safeParse({ ...heartbeat, tracking: { camera_main: { state: 'following' } } }).success, true);
  assert.equal(rendererHeartbeatSchema.safeParse({ ...heartbeat, tracking: { camera_main: { state: 'aiming' } } }).success, false);
});
