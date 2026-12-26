import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProductionStore } from '../src/production-store.js';
import { CommandSchema, LayerCropSchema, LayerMediaFrameSchema, LayerSchema, ProductionSchema } from '../src/production-schema.js';
import type { SceneLayer, StudioScene } from '../../shared/production.js';
import { createAnimation, sampleAnimation } from '../../frontend/src/lib/studio/animation.js';
import {
  dragCropHandle,
  dragPanInCrop,
  frameAspectPresetPatch,
  layerClipPathCss,
  layerMediaCss,
  patchLayerCrop,
  patchMediaFrame,
  resolveLayerClip,
  resolveMediaDrawRect,
} from '../../frontend/src/lib/studio/layer-crop.js';
import {
  captureActiveMorphSnapshot,
  captureSceneSnapshot,
  createProgramMorph,
  easeInOutCubic,
  morphOnFadeEnabled,
  sampleMorphFrame,
  sharedMorphSourceIds,
  type MorphSnapshot,
  type ProgramMorph,
} from '../../frontend/src/lib/studio/morph.js';
import { layerLook } from '../../frontend/src/lib/studio/steady-layers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

function makeLayer(id: string, patch: Partial<SceneLayer> = {}): SceneLayer {
  return {
    id,
    name: id,
    kind: 'source',
    sourceId: 'rode_a',
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    opacity: 1,
    fit: 'cover',
    text: '',
    color: '#ffffff',
    background: '#00000000',
    fontSize: 48,
    fontWeight: 500,
    align: 'center',
    radius: 0,
    ...patch,
  };
}

function makeScene(id: string, layers: SceneLayer[], background = '#101216'): StudioScene {
  return { id, name: id, background, layers };
}

test('crop, mediaFrame, and morphOnFade schema validation and store persistence', async () => {
  assert.equal(LayerCropSchema.safeParse({ top: 10, right: 20, bottom: 10, left: 20, shape: 'rect' }).success, true);
  assert.equal(LayerCropSchema.safeParse({ top: 0, right: 0, bottom: 0, left: 0, shape: 'ellipse' }).success, true);
  assert.equal(LayerCropSchema.safeParse({ top: 0, right: 50, bottom: 0, left: 50 }).success, false, 'horizontal crop > 95% rejected');
  assert.equal(LayerCropSchema.safeParse({ top: 60, right: 0, bottom: 40, left: 0 }).success, false, 'vertical crop > 95% rejected');
  assert.equal(LayerMediaFrameSchema.safeParse({ x: 0.35, y: 0.5, zoom: 1.8 }).success, true);
  assert.equal(LayerMediaFrameSchema.safeParse({ x: 0.5, y: 0.5, zoom: 4 }).success, false, 'zoom > 3 rejected');
  assert.equal(CommandSchema.safeParse({ type: 'set-transition-settings', morphOnFade: false }).success, true);

  const dir = await testTempDir('lumen-morph-schema-');
  try {
    const store = new ProductionStore(dir);
    await store.init();
    const initial = store.get();
    assert.equal(initial.morphOnFade, undefined);
    assert.equal(morphOnFadeEnabled(initial), true, 'morphOnFade defaults to enabled');

    let state = await store.command(initial.revision, { type: 'set-transition-settings', morphOnFade: false });
    assert.equal(state.morphOnFade, false);
    assert.equal(morphOnFadeEnabled(state), false);

    // Normal Studio scene save must preserve morphOnFade without overwriting it.
    state.sources.push({
      id: 'rode_a', name: 'Rode A', kind: 'camera', loop: false,
      audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 },
    });
    state.scenes[0].layers = [
      makeLayer('cam_layer', {
        x: 4, y: 8, width: 42, height: 84, radius: 16,
        crop: { top: 5, right: 10, bottom: 5, left: 10, shape: 'rect' },
        mediaFrame: { x: 0.35, y: 0.5, zoom: 1.25 },
      }),
    ];
    state = await store.save(state);
    assert.equal(state.morphOnFade, false);
    assert.deepEqual(state.scenes[0].layers[0].crop, { top: 5, right: 10, bottom: 5, left: 10, shape: 'rect' });
    assert.deepEqual(state.scenes[0].layers[0].mediaFrame, { x: 0.35, y: 0.5, zoom: 1.25 });

    const reopened = new ProductionStore(dir);
    await reopened.init();
    assert.equal(reopened.get().morphOnFade, false);
    assert.equal(ProductionSchema.safeParse(reopened.get()).success, true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('crop clip resolution, media framing, aspect presets, and CSS parity', () => {
  const portrait = makeLayer('cam', {
    x: 5, y: 10, width: 40, height: 80, radius: 20, fit: 'cover',
    crop: { top: 10, right: 5, bottom: 10, left: 5, shape: 'rect' },
    mediaFrame: { x: 0.25, y: 0.5, zoom: 1.5 },
  });
  const box = { x: 96, y: 108, w: 768, h: 864 };
  const clip = resolveLayerClip(portrait, box);
  assert.equal(Math.round(clip.x), Math.round(96 + 768 * 0.05));
  assert.equal(Math.round(clip.w), Math.round(768 * 0.9));
  assert.equal(clip.rx, 20);
  assert.equal(clip.ry, 20);

  const oval = resolveLayerClip(makeLayer('oval', { crop: { top: 0, right: 0, bottom: 0, left: 0, shape: 'ellipse' } }), box);
  assert.equal(oval.rx, box.w / 2);
  assert.equal(oval.ry, box.h / 2);
  assert.ok(layerClipPathCss(makeLayer('oval', { crop: { top: 0, right: 0, bottom: 0, left: 0, shape: 'ellipse' } }))?.startsWith('ellipse('));

  // Verify 16:9 camera inside tall portrait box with pan & zoom
  const drawCenter = resolveMediaDrawRect({ fit: 'cover', mediaFrame: { x: 0.5, y: 0.5, zoom: 1 } }, { x: 0, y: 0, w: 800, h: 900 }, 1920, 1080);
  assert.equal(Math.round(drawCenter.w), 1600);
  assert.equal(Math.round(drawCenter.h), 900);
  assert.equal(Math.round(drawCenter.x), -400);

  const drawLeft = resolveMediaDrawRect({ fit: 'cover', mediaFrame: { x: 0, y: 0.5, zoom: 1 } }, { x: 0, y: 0, w: 800, h: 900 }, 1920, 1080);
  assert.equal(Math.round(drawLeft.x), 0);

  const css = layerMediaCss(portrait);
  assert.equal(css.objectFit, 'cover');
  assert.equal(css.objectPosition, '25% 50%');
  assert.equal(css.transform, 'scale(1.5)');
  assert.equal(css.transformOrigin, '25% 50%');

  // Frame aspect presets stay on-canvas and compute accurate ratio
  const full = makeLayer('full');
  const preset45 = frameAspectPresetPatch(full, '4:5');
  assert.equal(preset45.fit, 'cover');
  assert.ok(Math.abs((preset45.width! * 19.2) / (preset45.height! * 10.8) - 4 / 5) < 0.01);
  assert.ok(preset45.x! >= 0 && preset45.x! + preset45.width! <= 100.01);

  // Patching back to default clears cleanly to null
  assert.equal(patchLayerCrop({ top: 10, right: 0, bottom: 0, left: 0, shape: 'rect' }, { top: 0 }), null);
  assert.equal(patchMediaFrame({ x: 0.2, y: 0.5, zoom: 1 }, { x: 0.5 }), null);
});

test('canvas crop handle drag and pan-in-crop behavior', () => {
  const dragged = dragCropHandle({ top: 0, right: 0, bottom: 0, left: 0, shape: 'rect' }, 'e', -30, 0);
  assert.equal(dragged.right, 30);
  const clamped = dragCropHandle({ top: 0, right: 80, bottom: 0, left: 10, shape: 'rect' }, 'w', 30, 0);
  assert.equal(clamped.left, 15, 'cannot exceed 95% total horizontal crop');

  // Portrait frame pan adjusts mediaFrame.x smoothly
  const pannedPortrait = dragPanInCrop({ x: 5, y: 10, width: 40, height: 80, fit: 'cover' }, null, { x: 0.5, y: 0.5, zoom: 1 }, 10, 0, 16 / 9);
  assert.ok((pannedPortrait.mediaFrame?.x ?? 0.5) < 0.5, 'dragging image right reveals left side (smaller focal x)');

  // 16:9 unzoomed layer with edge crop shifts underlying layer while keeping mask stationary on canvas
  const initialCrop = { top: 0, right: 30, bottom: 0, left: 20, shape: 'rect' as const };
  const pannedCropped = dragPanInCrop({ x: 0, y: 0, width: 100, height: 100, fit: 'cover' }, initialCrop, null, 5, 0, 16 / 9);
  assert.equal(pannedCropped.rect.x, 5);
  assert.equal(pannedCropped.crop?.left, 15);
  assert.equal(pannedCropped.crop?.right, 35);
  const visibleLeft = pannedCropped.rect.x + pannedCropped.rect.width * (pannedCropped.crop!.left / 100);
  const visibleRight = pannedCropped.rect.x + pannedCropped.rect.width * (1 - pannedCropped.crop!.right / 100);
  assert.equal(Math.round(visibleLeft), 20, 'mask left edge stays locked on screen');
  assert.equal(Math.round(visibleRight), 70, 'mask right edge stays locked on screen');
});

test('matched-source morph pairs shared sources, interpolates clip/draw/shape, and handles mid-morph interrupts', () => {
  const sceneA = makeScene('scene_a', [
    makeLayer('rode_full', { sourceId: 'rode_a', x: 0, y: 0, width: 100, height: 100, radius: 0 }),
  ], '#08090c');
  const sceneB = makeScene('scene_b', [
    makeLayer('rode_portrait', {
      sourceId: 'rode_a', x: 4, y: 8, width: 42, height: 84, radius: 24,
      crop: { top: 0, right: 0, bottom: 0, left: 0, shape: 'ellipse' },
      mediaFrame: { x: 0.35, y: 0.5, zoom: 1.2 },
    }),
    makeLayer('scripture', { sourceId: 'scripture_ch', x: 50, y: 8, width: 46, height: 84 }),
  ], '#16222c');

  assert.deepEqual(sharedMorphSourceIds(sceneA, sceneB), ['rode_a']);
  assert.deepEqual(sharedMorphSourceIds(sceneA, makeScene('unrelated', [makeLayer('other', { sourceId: 'other_cam' })])), []);

  const snapA = captureSceneSnapshot(sceneA, null);
  const morph = createProgramMorph(snapA, sceneB, 1000, 1000, [{ scene: sceneA, weight: 1 }], [], []);
  assert.ok(morph);
  assert.equal(morph.matched.length, 1);
  assert.equal(morph.outgoingOnly.length, 0);
  assert.equal(morph.incomingOnly.length, 1);

  const mediaSize = () => ({ width: 1920, height: 1080 });
  const start = sampleMorphFrame(morph, 1000, mediaSize);
  const mid = sampleMorphFrame(morph, 1500, mediaSize);
  const end = sampleMorphFrame(morph, 2000, mediaSize);

  const startMatched = start.items.find(i => i.kind === 'matched')!;
  const midMatched = mid.items.find(i => i.kind === 'matched')!;
  const endMatched = end.items.find(i => i.kind === 'matched')!;
  assert.equal(startMatched.kind, 'matched');
  assert.equal(midMatched.kind, 'matched');
  assert.equal(endMatched.kind, 'matched');

  // At t=0: full screen 1920x1080 uncropped; at t=0.5: smooth halfway; at t=1: portrait oval on left
  assert.equal(startMatched.clip.x, 0);
  assert.equal(startMatched.clip.w, 1920);
  assert.equal(startMatched.clip.rx, 0);
  assert.equal(easeInOutCubic(0.5), 0.5);
  assert.ok(midMatched.clip.x > 0 && midMatched.clip.x < endMatched.clip.x);
  assert.ok(midMatched.clip.w < 1920 && midMatched.clip.w > endMatched.clip.w);
  assert.ok(midMatched.clip.rx > 0 && midMatched.clip.rx < endMatched.clip.rx, 'rect morphs smoothly toward ellipse radii');
  assert.ok(midMatched.draw && midMatched.draw.w > 0, 'media draw rect smoothly interpolated');

  // Scripture stays above Rode A throughout morph
  const midIndices = mid.items.map(i => i.kind);
  assert.ok(midIndices.indexOf('matched') < midIndices.indexOf('incoming'));

  // Interrupt mid-morph at t=0.4 and reverse back to Scene A -> starts from exact current on-screen clip/draw
  const interruptedAt = 1400;
  const beforeInterrupt = sampleMorphFrame(morph, interruptedAt, mediaSize).items.find(i => i.kind === 'matched')!;
  assert.equal(beforeInterrupt.kind, 'matched');
  const midSnap = captureActiveMorphSnapshot(morph, interruptedAt, mediaSize);
  const reverse = createProgramMorph(midSnap, sceneA, interruptedAt, 600, [{ scene: sceneB, weight: 1 }], [], []);
  assert.ok(reverse);
  const reverseStart = sampleMorphFrame(reverse, interruptedAt, mediaSize).items.find(i => i.kind === 'matched')!;
  assert.equal(reverseStart.kind, 'matched');
  assert.ok(Math.abs(reverseStart.clip.x - beforeInterrupt.clip.x) < 0.01, 'interrupt has zero clip position jump');
  assert.ok(Math.abs(reverseStart.clip.w - beforeInterrupt.clip.w) < 0.01, 'interrupt has zero clip width jump');
  assert.ok(Math.abs(reverseStart.draw!.x - beforeInterrupt.draw!.x) < 0.01, 'interrupt has zero media draw jump');

  // Unrelated scenes fall back to null (normal crossfade)
  const unrelated = makeScene('scene_c', [makeLayer('other', { sourceId: 'cam_b' })]);
  assert.equal(createProgramMorph(snapA, unrelated, 1000, 500, [{ scene: sceneA, weight: 1 }], [], []), null);
});

// Text and colour layers in a Fade between scenes that share a camera. As in the
// app, every scene has layers of its own; the same thing in two scenes only looks the same.
const mediaSize = () => ({ width: 1920, height: 1080 });
let copies = 0;
const inScene = (name: string, patch: Partial<SceneLayer>) => makeLayer(`${name}_${++copies}`, { name, ...patch });
const camera = (patch: Partial<SceneLayer> = {}) => inScene('camera', patch);
const block = (name: string, patch: Partial<SceneLayer> = {}) =>
  inScene(name, { kind: 'shape', sourceId: undefined, background: '#ee2222', x: 5, y: 70, width: 50, height: 20, ...patch });
const words = (name: string, patch: Partial<SceneLayer> = {}) =>
  inScene(name, { kind: 'text', sourceId: undefined, text: name, x: 8, y: 74, width: 40, height: 12, ...patch });
const fadeTo = (from: MorphSnapshot, layers: SceneLayer[], startedAt = 0) => {
  const morph = createProgramMorph(from, makeScene('next', layers), startedAt, 600, [], [], []);
  assert.ok(morph);
  return morph;
};
const fade = (from: SceneLayer[], to: SceneLayer[]) => fadeTo(captureSceneSnapshot(makeScene('previous', from), null), to);
const moments = (startedAt = 0) => Array.from({ length: 13 }, (_, step) => startedAt + step * 50);
/** What a frame draws, bottom to top. */
const drawn = (morph: ProgramMorph, at: number) => sampleMorphFrame(morph, at, mediaSize).items.map(item => {
  if (item.kind === 'outgoing') return { kind: item.kind, name: item.captured.layer.name, strength: item.captured.opacity * item.alpha };
  if (item.kind === 'matched') return { kind: item.kind, name: item.to.name, strength: item.opacity };
  return { kind: item.kind, name: item.layer.name, strength: item.layer.opacity * (item.kind === 'steady' ? item.pose.opacity : item.alpha) };
});
const names = (morph: ProgramMorph, at: number) => drawn(morph, at).map(layer => layer.name);
/** How much of the picture behind it a layer hides, with all its copies: 1 = none of it shines through. */
const covers = (morph: ProgramMorph, at: number, name: string) =>
  1 - drawn(morph, at).filter(layer => layer.name === name).reduce((rest, layer) => rest * (1 - layer.strength), 1);

test('text and colour that look the same in both scenes are drawn once, at full strength, for the whole Fade', () => {
  const morph = fade([camera(), block('logo'), words('welcome')],
    [camera({ x: 60, width: 40 }), block('logo'), words('welcome'), words('title')]);
  assert.deepEqual(morph.steady.map(entry => entry.layer.name), ['logo', 'welcome']);
  for (const at of moments()) {
    for (const name of ['logo', 'welcome']) {
      assert.equal(covers(morph, at, name), 1, `${name} at ${at} ms`);
      assert.equal(names(morph, at).filter(other => other === name).length, 1, 'one copy is one draw');
    }
    assert.deepEqual(names(morph, at).slice(0, 3), ['camera', 'logo', 'welcome'], `the order of both scenes at ${at} ms`);
  }
  // A layer that lets part of the picture through keeps doing exactly that.
  const half = fade([camera(), block('logo', { opacity: 0.5 })], [camera(), block('logo', { opacity: 0.5 })]);
  for (const at of moments()) assert.equal(covers(half, at, 'logo'), 0.5);
  // Text and colour alone never turn a plain crossfade into a morph.
  assert.equal(createProgramMorph(captureSceneSnapshot(makeScene('a', [block('logo')]), null), makeScene('b', [block('logo')]), 0, 600, [], [], []), null);
});

test('a changed layer and a layer of one scene only keep fading', () => {
  const morph = fade([camera(), block('logo'), words('old')], [camera(), block('logo', { background: '#2222ee' }), words('new')]);
  assert.deepEqual(morph.steady, []);
  assert.deepEqual(drawn(morph, 300).map(({ kind, name, strength }) => `${kind} ${name} ${strength}`),
    ['matched camera 1', 'outgoing logo 0.5', 'incoming logo 0.5', 'outgoing old 0.5', 'incoming new 0.5']);

  // Every property either belongs to the look of a layer or does not. A new one needs a place in one of these lists.
  const text = words('welcome');
  const seen = {
    kind: 'shape', x: 9, y: 75, width: 41, height: 13, opacity: 0.9, text: 'Hello', color: '#ffff00', background: '#222222',
    backgroundGradient: 'linear-gradient(90deg, #111111, #222222)', fillOpacity: 0.5, fontSize: 50, fontWeight: 600, align: 'left',
    fontFamily: 'georgia', italic: true, underline: true, lineHeight: 1.5, letterSpacing: 2, verticalAlign: 'top', textTransform: 'uppercase',
    textStroke: { color: '#000000', width: 2 }, textShadow: { color: '#000000', blur: 4, offsetX: 0, offsetY: 2 },
    textPadding: { top: 4, right: 4, bottom: 4, left: 4 }, radius: 8, crop: { top: 5, right: 0, bottom: 0, left: 0, shape: 'rect' },
    mediaBackground: { kind: 'image', url: '/media/a.png', fit: 'cover', position: { x: 0.5, y: 0.5 }, dim: 0, loop: true },
  };
  const unseen = {
    id: 'other', name: 'Other', locked: true, sourceId: 'rode_a', fit: 'contain', mediaFrame: { x: 0.2, y: 0.5, zoom: 2 }, tracking: {},
    scripture: {}, lyrics: {}, channelStyle: 'overlay', timerUseChannelStyle: false,
  };
  assert.deepEqual([...Object.keys(seen), ...Object.keys(unseen), 'visible', 'animation'].sort(), Object.keys(LayerSchema.shape).sort());
  const look = (patch: object) => layerLook({ ...text, ...patch } as SceneLayer);
  for (const [property, value] of Object.entries(seen)) assert.notEqual(look({ [property]: value }), look({}), `${property} can be seen`);
  for (const [property, value] of Object.entries(unseen)) assert.equal(look({ [property]: value }), look({}), `${property} cannot be seen`);
  // An edit can leave the same look behind in other words.
  assert.equal(look({ color: '#FFFFFF', backgroundGradient: null, mediaBackground: null, crop: null, fillOpacity: 1, italic: false, lineHeight: 1.24 }), look({}));
  // Two layers with the same fill video each play it from their own start.
  const video = { mediaBackground: { ...seen.mediaBackground, kind: 'video', url: '/media/a.mp4' } };
  assert.equal(look(video), look(video));
  assert.notEqual(look({ ...video, id: 'other' }), look(video));
});

test('a steady layer stays between the layers that belong below and above it in either scene', () => {
  const morph = fade([camera(), block('shade', { background: '#000000' }), words('old line'), block('logo'), words('old')],
    [camera(), block('logo'), words('new'), words('more'), words('most')]);
  for (const at of moments().slice(1, -1)) {
    assert.deepEqual(names(morph, at), ['camera', 'shade', 'old line', 'logo', 'new', 'more', 'old', 'most'], `at ${at} ms`);
  }

  // The camera goes from full screen, below the logo, to a small picture on top of everything: it must not cover the logo on its way.
  const full = [camera(), block('logo'), words('old')];
  const small = [inScene('slides', { sourceId: 'slides' }), block('logo'), words('new'), camera({ x: 70, y: 5, width: 25, height: 25 })];
  for (const change of [fade(full, small), fade(small, full)]) for (const at of moments()) {
    assert.equal(covers(change, at, 'logo'), 1);
    assert.ok(names(change, at).indexOf('camera') < names(change, at).indexOf('logo'), `camera below the logo at ${at} ms`);
    assert.ok(!names(change, at).includes('slides') || names(change, at).indexOf('slides') < names(change, at).indexOf('camera'), 'slides below the camera');
  }

  // Layers that overlap and swap places have no order that suits both scenes. One of them has to fade.
  const swapped = fade([camera(), block('logo'), block('panel', { background: '#222222', x: 30 })], [camera(), block('panel', { background: '#222222', x: 30 }), block('logo')]);
  assert.deepEqual(swapped.steady.map(entry => entry.layer.name), ['panel']);
  assert.deepEqual(names(swapped, 300), ['camera', 'logo', 'panel', 'logo']);
  // Side by side, the order cannot be seen, and both stand still.
  const apart = fade([camera(), block('logo'), block('panel', { x: 60, width: 30 })], [camera(), block('panel', { x: 60, width: 30 }), block('logo')]);
  assert.equal(apart.steady.length, 2);
});

test('a Fade that interrupts another one keeps shared text and colour in place', () => {
  const first = fade([camera(), block('logo'), words('one')], [camera({ width: 50 }), block('logo'), words('two')]);
  const second = fadeTo(captureActiveMorphSnapshot(first, 250, mediaSize), [camera(), block('logo'), words('three')], 250);
  for (const at of moments(250)) assert.equal(covers(second, at, 'logo'), 1, `at ${at} ms`);
  assert.deepEqual(names(second, 250), names(first, 250), 'the interrupted picture goes on in the same order');

  // Back to the scene that was leaving: its text comes back from where it was, below the text that was arriving.
  const back = fadeTo(captureActiveMorphSnapshot(first, 250, mediaSize), [camera(), block('logo'), words('one')], 250);
  assert.deepEqual(names(back, 250), ['camera', 'logo', 'one', 'two']);
  assert.ok(Math.abs(covers(back, 250, 'one') - covers(first, 250, 'one')) < 1e-9, 'no jump');
  const returning = moments(250).map(at => covers(back, at, 'one'));
  assert.ok(returning.every((value, step) => !step || value >= returning[step - 1]), `never dims again: ${returning}`);
  assert.ok(returning.at(-1)! > 0.999999);
});

test('entrances of text and colour still play, and one that is caught half-way settles', () => {
  // A Take starts the entrances of the next scene, also for a layer the last scene already had.
  const entering = fade([camera(), block('logo')], [camera(), block('logo', { animation: createAnimation('slide-up') })]);
  assert.deepEqual(entering.steady, []);
  assert.deepEqual(entering.incomingOnly.map(entry => entry.layer.name), ['logo']);

  const animation = createAnimation('slide-up'), caught = sampleAnimation(animation, 200);
  assert.ok(caught.y > 0 && caught.opacity < 1);
  const morph = fadeTo(captureSceneSnapshot(makeScene('previous', [camera(), block('logo', { animation })]), 200), [camera(), block('logo')]);
  const poses = moments().map(at => sampleMorphFrame(morph, at, mediaSize).items.flatMap(item => item.kind === 'steady' ? [item.pose] : [])[0]);
  assert.ok(Math.abs(poses[0].y - caught.y) < 1e-9 && Math.abs(poses[0].opacity - caught.opacity) < 1e-9, 'it goes on from where it was');
  assert.ok(poses.every((pose, step) => !step || pose.y <= poses[step - 1].y && pose.opacity >= poses[step - 1].opacity));
  assert.ok(Math.abs(poses.at(-1)!.y) < 1e-9 && poses.at(-1)!.opacity > 0.999999, 'and arrives where the scene has it');
});
