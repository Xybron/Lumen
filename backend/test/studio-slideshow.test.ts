import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initialProduction, ProductionSchema, SourceSchema } from '../src/production-schema.js';
import { ProductionStore } from '../src/production-store.js';
import { RecordingStore } from '../src/production-recordings.js';
import { ProductionDataTransfer, portableStudioDependencies } from '../src/production-data-transfer.js';
import { resolveMediaUsage } from '../src/media-usage.js';
import type { Content } from '../src/schema.js';
import type { StudioSource } from '../../shared/production.js';
import {
  SlideshowPlayer,
  computeSlideTransform,
  createDefaultSlideshowConfig,
  effectiveTransitionMs,
  shouldUseBlurBackdrop,
} from '../../frontend/src/lib/studio/slideshow.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

function makeSlideshowSource(slides = [
  { id: 's1', url: '/media/backgrounds/welcome.png', eyebrow: 'WELCOME', title: 'Sunday Service', subtitle: 'Doors open' },
  { id: 's2', url: '/media/backgrounds/youth.png', title: 'Youth Night' },
  { id: 's3', url: '/media/backgrounds/sanctuary.png' },
]): StudioSource {
  return {
    id: 'ss_main',
    name: 'Pre-Service Reel',
    kind: 'slideshow',
    loop: true,
    slideshow: createDefaultSlideshowConfig(slides),
    playback: { paused: false, restart: 0 },
    audio: { volume: 0, muted: true, mode: 'follow', delayMs: 0 },
  };
}

test('slideshow source schema validation, main-audio guard, and store persistence', async () => {
  const valid = makeSlideshowSource();
  assert.equal(SourceSchema.safeParse(valid).success, true);

  // Empty slideshow rejected
  const empty = makeSlideshowSource([]);
  assert.equal(SourceSchema.safeParse(empty).success, false);

  // Duplicate slide IDs rejected
  const dup = makeSlideshowSource([
    { id: 's1', url: '/media/backgrounds/a.png' },
    { id: 's1', url: '/media/backgrounds/b.png' },
  ]);
  assert.equal(SourceSchema.safeParse(dup).success, false);

  // Remote URL rejected
  const remote = makeSlideshowSource([{ id: 's1', url: 'https://example.com/pic.jpg' }]);
  assert.equal(SourceSchema.safeParse(remote).success, false);

  const dir = await testTempDir('lumen-slideshow-store-');
  try {
    const store = new ProductionStore(dir);
    await store.init();
    const state = store.get();
    state.sources.push(valid);
    const saved = await store.save(state);
    assert.equal(saved.sources.length, 1);
    assert.equal(saved.sources[0].kind, 'slideshow');
    assert.equal(saved.sources[0].slideshow?.slides.length, 3);

    // Slideshow cannot supply main audio
    await assert.rejects(
      () => store.command(saved.revision, { type: 'set-main-audio', sourceId: valid.id }),
      /cannot supply main audio/i,
    );

    const invalidDoc = initialProduction();
    invalidDoc.sources.push(valid);
    invalidDoc.mainAudioSourceId = valid.id;
    assert.equal(ProductionSchema.safeParse(invalidDoc).success, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('slideshow media dependencies are protected from deletion, tracked in Media Usage, and remapped on export/import', async () => {
  const dir = await testTempDir('lumen-slideshow-transfer-');
  const backupDir = path.join(dir, 'backup');
  try {
    const store = new ProductionStore(dir);
    await store.init();
    const recordings = new RecordingStore(path.join(dir, 'recordings'));
    await recordings.init();
    const transfer = new ProductionDataTransfer(store, recordings, undefined, () => false);

    const source = makeSlideshowSource();
    const draft = store.get();
    draft.sources.push(source);
    draft.scenes[0].layers.push({
      id: 'layer_ss',
      name: 'Pre-Service Reel',
      kind: 'source',
      sourceId: source.id,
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
      fontWeight: 600,
      align: 'center',
      radius: 0,
    });
    const saved = await store.save(draft);

    // Media usage tracks every slide URL in the slideshow
    const emptyContent: Content = {
      version: 1,
      revision: 0,
      updatedAt: new Date().toISOString(),
      channels: [],
      playlists: [],
      sources: [],
      music: { current: null, queue: [], playing: false, repeat: 'off', volume: 0.8 },
    };
    const usage = resolveMediaUsage(emptyContent, saved);
    assert.ok(usage.get('media/backgrounds/welcome.png')?.some(u => u.type === 'source'), 'slide 1 tracked');
    assert.ok(usage.get('media/backgrounds/youth.png')?.some(u => u.type === 'source'), 'slide 2 tracked');
    assert.ok(usage.get('media/backgrounds/sanctuary.png')?.some(u => u.type === 'source'), 'slide 3 tracked');

    // Deletion lock blocks removing any image used by the slideshow
    await assert.rejects(
      () => transfer.withUnusedMedia(['media/backgrounds/youth.png'], async () => 'deleted'),
      /used by a Studio source/i,
    );

    // Export collects every slide image dependency
    const exported = await transfer.exportScenes([saved.scenes[0].id]);
    const deps = portableStudioDependencies(exported);
    assert.deepEqual(deps.mediaIds.sort(), [
      'media/backgrounds/sanctuary.png',
      'media/backgrounds/welcome.png',
      'media/backgrounds/youth.png',
    ]);

    // Import remaps every slide URL and keeps slideshow active (not paused)
    await transfer.transaction(backupDir, async tx => {
      await tx.importScenes(exported, {
        media: {
          'media/backgrounds/welcome.png': '/media/backgrounds/imported-welcome.png',
          'media/backgrounds/youth.png': '/media/backgrounds/imported-youth.png',
          'media/backgrounds/sanctuary.png': '/media/backgrounds/imported-sanctuary.png',
        },
        channels: {},
      });
      await tx.prepare();
      tx.commitSync();
      tx.publish();
    });

    const afterImport = store.get();
    const importedSource = afterImport.sources.find(s => s.id !== source.id && s.kind === 'slideshow');
    assert.ok(importedSource, 'imported slideshow created');
    assert.equal(importedSource.playback?.paused, false, 'imported slideshow stays animated');
    assert.deepEqual(
      importedSource.slideshow?.slides.map(s => s.url),
      [
        '/media/backgrounds/imported-welcome.png',
        '/media/backgrounds/imported-youth.png',
        '/media/backgrounds/imported-sanctuary.png',
      ],
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('SlideshowPlayer continuous Apple Grow motion, overlapping crossfade, live edits, and manual step while paused', () => {
  const source = makeSlideshowSource();
  source.slideshow!.durationMs = 5000;
  source.slideshow!.transitionMs = 1000;
  const player = new SlideshowPlayer();

  // Initial sample at t=0
  const f0 = player.sample(source, 0)!;
  assert.equal(f0.current.id, 's1');
  assert.equal(f0.previous, null);
  assert.equal(f0.isCrossfading, false);
  assert.ok(f0.preloadUrls.includes('/media/backgrounds/welcome.png'));
  assert.ok(f0.preloadUrls.includes('/media/backgrounds/youth.png'));

  // Advance in 100ms steps up to 5000ms (triggers crossfade into s2)
  for (let t = 100; t <= 4900; t += 100) player.sample(source, t);
  const fStartFade = player.sample(source, 5000)!;
  assert.equal(fStartFade.current.id, 's2');
  assert.equal(fStartFade.previous?.id, 's1');
  assert.equal(fStartFade.isCrossfading, true);
  assert.equal(fStartFade.fadeProgress, 0);

  // Mid-crossfade at t=5500: both slides keep moving continuously (outgoing age kept advancing!)
  const fMid = player.sample(source, 5250)!;
  const fMid2 = player.sample(source, 5500)!;
  assert.equal(fMid2.current.id, 's2');
  assert.equal(fMid2.previous?.id, 's1');
  assert.ok(fMid2.fadeProgress > 0.45 && fMid2.fadeProgress < 0.55);
  assert.ok(fMid2.previousAgeMs > fMid.previousAgeMs, 'outgoing slide keeps growing during crossfade');

  // Finish crossfade at t=6050
  for (let t = 5700; t <= 6100; t += 100) player.sample(source, t);
  const fSettled = player.sample(source, 6100)!;
  assert.equal(fSettled.current.id, 's2');
  assert.equal(fSettled.previous, null);

  // Live edit: add slide s4 and edit caption on s2 -> must NOT reset back to s1!
  source.slideshow!.slides.push({ id: 's4', url: '/media/backgrounds/extra.png' });
  source.slideshow!.slides[1].eyebrow = 'UPDATED';
  const fAfterEdit = player.sample(source, 6200)!;
  assert.equal(fAfterEdit.current.id, 's2');
  assert.equal(fAfterEdit.current.eyebrow, 'UPDATED');

  // Pause & manually step to slide s4 -> still crossfades smoothly while paused!
  source.playback = { paused: true, restart: 0, step: 1, targetSlideId: 's4' };
  const fJump = player.sample(source, 6300)!;
  assert.equal(fJump.current.id, 's4');
  assert.equal(fJump.previous?.id, 's2');
  assert.equal(player.needsContinuousRender(source), true, 'crossfade completes even when paused');

  for (let t = 6500; t <= 7500; t += 200) player.sample(source, t);
  const fPausedDone = player.sample(source, 7600)!;
  assert.equal(fPausedDone.current.id, 's4');
  assert.equal(fPausedDone.previous, null);
  assert.equal(player.needsContinuousRender(source), false, 'idles once paused and settled');
});

test('Ken Burns motion stays strictly inside overscan bounds and smart blur backdrop detects square/portrait flyers', () => {
  const motions = ['apple-grow', 'grow', 'pull-out', 'drift', 'none'] as const;
  const intensities = ['subtle', 'cinematic', 'bold'] as const;
  for (const motion of motions) {
    for (const intensity of intensities) {
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        for (let idx = 0; idx < 6; idx++) {
          const tf = computeSlideTransform(motion, intensity, p, idx);
          assert.ok(tf.scale >= 1, `${motion}/${intensity} scale >= 1`);
          const maxSafeOffset = (tf.scale - 1) / 2 + 1e-9;
          assert.ok(Math.abs(tf.offsetXFraction) <= maxSafeOffset, `${motion} X offset stays within overscan`);
          assert.ok(Math.abs(tf.offsetYFraction) <= maxSafeOffset, `${motion} Y offset stays within overscan`);
        }
      }
    }
  }

  // 16:9 landscape photo fills 16:9 frame directly (no unnecessary blur pillars)
  assert.equal(shouldUseBlurBackdrop('blur-backdrop', 1920, 1080, 1920, 1080), false);
  // 1:1 square Instagram church flyer gets smart blurred backdrop
  assert.equal(shouldUseBlurBackdrop('blur-backdrop', 1080, 1080, 1920, 1080), true);
  // 9:16 vertical WhatsApp flyer gets smart blurred backdrop
  assert.equal(shouldUseBlurBackdrop('blur-backdrop', 1080, 1920, 1920, 1080), true);
  // Explicit cover mode disables blurred backdrop
  assert.equal(shouldUseBlurBackdrop('cover', 1080, 1080, 1920, 1080), false);

  // Effective transition stays clamped below duration
  assert.equal(effectiveTransitionMs({ durationMs: 3000, transitionMs: 4000 }), 1950);
});
