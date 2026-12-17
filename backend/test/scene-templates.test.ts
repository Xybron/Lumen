import test from 'node:test';
import assert from 'node:assert/strict';
import { initialProduction, ProductionSchema, SceneSchema, SourceSchema } from '../src/production-schema.js';
import type { Channel } from '../../frontend/src/types.js';
import type { StudioSource } from '../../shared/production.js';
import {
  SCENE_TEMPLATES,
  SCENE_TEMPLATE_CATEGORIES,
  buildSceneFromTemplate,
  defaultSlotBindings,
  slotBindingOptions,
  type TemplateSlotRole,
} from '../../frontend/src/lib/studio/scene-templates.js';
import { sharedMorphSourceIds } from '../../frontend/src/lib/studio/morph.js';

const sampleSources: StudioSource[] = [
  { id: 'rode_a', name: 'Rode A', kind: 'camera', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } },
  { id: 'cam_b', name: 'Wide Cam', kind: 'camera', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } },
  { id: 'screen_1', name: 'Slides Window', kind: 'screen', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } },
  {
    id: 'reel_1',
    name: 'Pre-Service Reel',
    kind: 'slideshow',
    loop: true,
    slideshow: {
      slides: [{ id: 's1', url: '/media/backgrounds/welcome.jpg', eyebrow: 'WELCOME', title: 'Sunday Service' }],
      durationMs: 9000,
      transitionMs: 2000,
      motion: 'apple-grow',
      intensity: 'cinematic',
      scrim: 'subtle',
      fitMode: 'blur-backdrop',
      showCaptions: true,
      captionPosition: 'bottom-left',
      showProgress: false,
      shuffle: false,
    },
    audio: { volume: 0, muted: true, mode: 'follow', delayMs: 0 },
  },
];

const sampleChannels: Channel[] = [
  { id: 'ch_scripture', name: 'Scripture', kind: 'scripture', playlistId: 'p_scr', defaultMode: 'manual' },
  { id: 'ch_lyrics', name: 'Lyrics', kind: 'lyrics', playlistId: 'p_lyr', defaultMode: 'manual' },
  { id: 'ch_notes', name: 'Notes', kind: 'notes', playlistId: 'p_not', defaultMode: 'manual' },
  { id: 'ch_pres', name: 'Announcements', kind: 'presentation', playlistId: 'p_pre', defaultMode: 'manual' },
  { id: 'ch_timer', name: 'Countdown', kind: 'timer', playlistId: 'p_tim', defaultMode: 'manual' },
];

test('all 30 scene templates cover every category and validate strictly with real bindings and placeholders', () => {
  assert.equal(SCENE_TEMPLATES.length, 30);
  assert.equal(new Set(SCENE_TEMPLATES.map(t => t.id)).size, SCENE_TEMPLATES.length, 'template IDs are unique');
  for (const cat of SCENE_TEMPLATE_CATEGORIES) {
    assert.ok(SCENE_TEMPLATES.some(t => t.category === cat.id), `category ${cat.id} has templates`);
  }

  for (const template of SCENE_TEMPLATES) {
    // 1. Real bindings (existing cameras/screen + unregistered Lumen channels)
    const bindings = defaultSlotBindings(template, sampleSources, sampleChannels);
    const built = buildSceneFromTemplate(template, bindings, sampleSources, sampleChannels, `${template.name} Live`);
    assert.equal(SceneSchema.safeParse(built.scene).success, true, `${template.id} passes SceneSchema with real bindings`);
    for (const src of built.newSources) {
      assert.equal(SourceSchema.safeParse(src).success, true, `${template.id} auto-created source passes SourceSchema`);
      assert.equal(src.audio.muted, true, `${template.id} auto-created channel source starts safely muted`);
      assert.equal(src.audio.mode, 'follow');
    }
    const doc = initialProduction();
    doc.sources = [...sampleSources, ...built.newSources];
    doc.scenes = [built.scene];
    doc.previewSceneId = built.scene.id;
    assert.equal(ProductionSchema.safeParse(doc).success, true, `${template.id} validates inside ProductionSchema`);

    // 2. Empty station (all placeholders)
    const emptyBindings = defaultSlotBindings(template, [], []);
    const fallback = buildSceneFromTemplate(template, emptyBindings, [], []);
    assert.equal(SceneSchema.safeParse(fallback.scene).success, true, `${template.id} passes SceneSchema with placeholders`);
    assert.equal(fallback.newSources.length, 0);
    assert.ok(fallback.scene.layers.every(l => l.kind !== 'source'), `${template.id} placeholders have no dangling sourceId`);
  }
});

test('templates auto-bind distinct dual cameras and immediately enable morph on shared sources', () => {
  const dual = SCENE_TEMPLATES.find(t => t.id === 'split-dual-camera')!;
  const dualBindings = defaultSlotBindings(dual, sampleSources, sampleChannels);
  assert.equal(dualBindings.camera, 'src:rode_a');
  assert.equal(dualBindings.camera2, 'src:cam_b', 'dual camera template chooses two distinct cameras when available');

  const fullTpl = SCENE_TEMPLATES.find(t => t.id === 'camera-full')!;
  const splitTpl = SCENE_TEMPLATES.find(t => t.id === 'split-camera-scripture')!;
  const fullScene = buildSceneFromTemplate(fullTpl, defaultSlotBindings(fullTpl, sampleSources, sampleChannels), sampleSources, sampleChannels).scene;
  const splitScene = buildSceneFromTemplate(splitTpl, defaultSlotBindings(splitTpl, sampleSources, sampleChannels), sampleSources, sampleChannels).scene;
  assert.deepEqual(sharedMorphSourceIds(fullScene, splitScene), ['rode_a'], 'scenes built from templates share Rode A for instant Morph on Fade');

  const idleTpl = SCENE_TEMPLATES.find(t => t.id === 'service-idle-slideshow')!;
  const splitReelTpl = SCENE_TEMPLATES.find(t => t.id === 'service-slideshow-split-timer')!;
  assert.equal(defaultSlotBindings(idleTpl, sampleSources, sampleChannels).slideshow, 'src:reel_1');
  const idleScene = buildSceneFromTemplate(idleTpl, defaultSlotBindings(idleTpl, sampleSources, sampleChannels), sampleSources, sampleChannels).scene;
  const splitReelScene = buildSceneFromTemplate(splitReelTpl, defaultSlotBindings(splitReelTpl, sampleSources, sampleChannels), sampleSources, sampleChannels).scene;
  assert.deepEqual(sharedMorphSourceIds(idleScene, splitReelScene), ['reel_1'], 'slideshow templates share reel_1 for smooth Morph on Fade');
});

test('presentation slots offer prayer and announcement channels and bind them into the scene', () => {
  const prayer: Channel = { id: 'ch_prayer', name: 'Prayer Requests', kind: 'prayer', playlistId: 'p_pry', defaultMode: 'manual' };
  const announcement: Channel = { id: 'ch_news', name: 'Weekly News', kind: 'announcement', playlistId: 'p_ann', defaultMode: 'manual' };
  const channels = [...sampleChannels, prayer, announcement];
  const offered = (role: TemplateSlotRole, sources: StudioSource[], stationChannels: Channel[]) =>
    slotBindingOptions(role, sources, stationChannels).map(option => option.value);

  const options = slotBindingOptions('presentation', [], channels);
  assert.deepEqual(options.map(option => option.value), ['ch:ch_pres', 'ch:ch_prayer', 'ch:ch_news', 'placeholder']);
  assert.deepEqual(options[1], { value: 'ch:ch_prayer', label: 'Prayer Requests', group: 'Lumen channels', channelId: 'ch_prayer' });
  for (const role of ['scripture', 'lyrics', 'notes', 'timer'] as const) {
    const values = offered(role, [], channels);
    assert.ok(!values.includes('ch:ch_prayer') && !values.includes('ch:ch_news'), `${role} slots leave prayer and announcement channels out`);
  }

  // A prayer channel already added to Studio is offered once, as its Studio source, and templates bind to it.
  const prayerSource: StudioSource = { id: 'src_prayer', name: 'Prayer Requests', kind: 'channel', channelId: 'ch_prayer', loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } };
  assert.deepEqual(offered('presentation', [prayerSource], channels), ['src:src_prayer', 'ch:ch_pres', 'ch:ch_news', 'placeholder']);
  const pip = SCENE_TEMPLATES.find(t => t.id === 'pip-presentation-camera')!;
  const pipBindings = defaultSlotBindings(pip, [prayerSource], [prayer]);
  assert.equal(pipBindings.presentation, 'src:src_prayer');
  const pipBuilt = buildSceneFromTemplate(pip, pipBindings, [prayerSource], [prayer]);
  assert.equal(pipBuilt.newSources.length, 0);
  assert.ok(pipBuilt.scene.layers.some(l => l.kind === 'source' && l.sourceId === 'src_prayer'), 'the prayer source fills the Presentation slot');

  // On a station whose only slide channel is an announcement channel, the Announcements slot binds to it.
  const announcements = SCENE_TEMPLATES.find(t => t.id === 'service-countdown-announcements')!;
  const bindings = defaultSlotBindings(announcements, [], [announcement]);
  assert.equal(bindings.presentation, 'ch:ch_news');
  const built = buildSceneFromTemplate(announcements, bindings, [], [announcement]);
  assert.equal(built.newSources.length, 1);
  assert.equal(built.newSources[0].channelId, 'ch_news');
  assert.ok(built.scene.layers.some(l => l.kind === 'source' && l.sourceId === built.newSources[0].id), 'the announcement channel fills the Announcements slot');
  assert.equal(SceneSchema.safeParse(built.scene).success, true);
});
