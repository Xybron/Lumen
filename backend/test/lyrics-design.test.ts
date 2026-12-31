import assert from 'node:assert/strict';
import test from 'node:test';
import { LayerSchema, initialProduction } from '../src/production-schema.js';
import { lyricsContent, lyricsStyle, lyricsPreset, layoutLyrics, createLyricsLayoutCache, LYRICS_PRESETS } from '../../frontend/src/lib/studio/lyrics-design.js';
import type { ElementTextStyle } from '../../frontend/src/lib/studio/layer-text-layout.js';
import type { Item } from '../../frontend/src/types';
import type { SceneLayer, LyricsElement } from '../../shared/production.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
const item: Item = { id: 'cue_test', type: 'lyrics', durationMs: 0, title: 'Together in this place', body: 'Let every voice rise together\nLet every heart sing as one', reference: 'Chorus', subtitle: 'Lumen · Sample lyrics' };
const layer = (patch: Partial<SceneLayer> = {}): SceneLayer => ({ ...initialProduction().scenes[0].layers[0], ...lyricsPreset('ribbon'), ...patch });
const measure = (text: string, style: ElementTextStyle) => text.length * style.fontSize * .55 + Math.max(0, text.length - 1) * (style.letterSpacing ?? 0);
const elements: LyricsElement[] = ['body', 'title', 'section', 'credits'];

test('lyrics content preserves line/stanza breaks and separates song metadata', () => {
  assert.deepEqual(lyricsContent(item), { body: item.body, title: item.title, section: item.reference, credits: item.subtitle });
  assert.equal(lyricsContent({ ...item, stanzas: [{ id: 'a', lines: 'One\nTwo' }, { id: 'b', lines: 'Three\nFour' }] }).body, 'One\nTwo\n\nThree\nFour');
  assert.equal(lyricsContent({ ...item, reference: '' }).section, '', 'A part without a name has none on screen');
  assert.equal(lyricsContent({ ...item, body: '' }).body, '', 'A title is never substituted for missing lyrics');
});

test('all 16 visibility combinations fit without changing the shared song', () => {
  const copy = structuredClone(item);
  for (let mask = 0; mask < 16; mask++) {
    const design = layer(); design.lyrics!.layout = 'split';
    elements.forEach((key, i) => design.lyrics![key]!.visible = !!(mask & 1 << i));
    const result = layoutLyrics(item, design, 1728, 270, measure);
    elements.forEach((key, i) => assert.equal(result.blocks.some(block => block.key === key), !!(mask & 1 << i)));
    for (const block of result.blocks) {
      assert.ok(block.x >= result.insets.left && block.x + block.width <= 1728 - result.insets.right + .001);
      assert.ok(block.y >= result.insets.top && block.y + block.lines.length * block.lineHeight <= 270 - result.insets.bottom + .001);
      assert.ok(block.lines.every(line => measure(line, block.style) <= block.width + .001));
      if (mask === 1) assert.equal(block.width, 1728 - result.insets.left - result.insets.right, 'Lyrics-only fills the available column');
    }
  }
  assert.deepEqual(item, copy);
});

test('each element keeps independent styling, bounded fitting and deliberate line breaks', () => {
  const design = layer();
  design.lyrics!.body = { fontFamily: 'courier', fontSize: 80, align: 'right', color: '#7dd3fc', textTransform: 'uppercase' };
  design.lyrics!.title = { visible: true, fontFamily: 'georgia', fontSize: 25, align: 'left', color: '#c5a0ff' };
  for (const [w,h] of [[1728,270],[500,200],[150,100]]) {
    const result = layoutLyrics({ ...item, body: 'LongUnbrokenLyric'.repeat(12) }, design, w, h, measure);
    const body = result.blocks.find(block => block.key === 'body')!;
    assert.equal(body.lines.join(''), 'LONGUNBROKENLYRIC'.repeat(12));
    assert.equal(body.style.fontFamily, 'courier'); assert.equal(body.style.align, 'right'); assert.equal(body.style.color, '#7dd3fc');
    const title = result.blocks.find(block => block.key === 'title')!;
    assert.equal(title.style.fontFamily, 'georgia'); assert.equal(title.style.color, '#c5a0ff');
    for (const block of result.blocks) assert.ok(block.y + block.lines.length * block.lineHeight <= h + .001);
  }
  const result = layoutLyrics(item, layer(), 1728, 270, measure);
  assert.deepEqual(result.blocks.find(block => block.key === 'body')!.lines, item.body!.split('\n'));
});

test('legacy layer typography is inherited until an element is customized', () => {
  const legacy = layer({ lyrics: undefined, fontFamily: 'georgia', color: '#ffeedd', fontSize: 60, italic: true });
  assert.equal(lyricsStyle(legacy,'body').fontFamily, 'georgia'); assert.equal(lyricsStyle(legacy,'body').fontSize, 60);
  assert.equal(lyricsStyle(legacy,'title').visible, false); assert.equal(lyricsStyle(legacy,'credits').visible, true);
  legacy.lyrics = { title: { visible: true, color: '#123456' } };
  assert.equal(lyricsStyle(legacy,'title').color, '#123456'); assert.equal(lyricsStyle(legacy,'body').color, '#ffeedd');
  assert.equal(lyricsStyle(legacy,'title').italic, true);
});

test('the name of a song part stays off the screen until a scene switches it on', () => {
  const designs = [layer({ lyrics: undefined }), layer({ lyrics: { body: { fontSize: 60 } } }), ...LYRICS_PRESETS.map(preset => layer(lyricsPreset(preset.id)))];
  for (const design of designs) {
    assert.equal(lyricsStyle(design, 'section').visible, false);
    assert.deepEqual(layoutLyrics(item, design, 1728, 400, measure).blocks.filter(block => block.key === 'section'), []);
    const shown = structuredClone(design); shown.lyrics = { ...shown.lyrics, section: { ...shown.lyrics?.section, visible: true } };
    const name = layoutLyrics(item, shown, 1728, 400, measure).blocks.find(block => block.key === 'section')!;
    assert.equal(name.lines.join(' ').toLowerCase(), 'chorus');
  }
});

test('layout caching invalidates for cue changes, stanza edits, geometry and individual styling', () => {
  let measurements = 0;
  const cached = createLyricsLayoutCache((text, style) => { measurements++; return measure(text, style); });
  const cue = structuredClone(item), design = layer();
  let previous = cached(cue, design, 1728, 270), count = measurements;
  assert.equal(cached(cue, design, 1728, 270), previous); assert.equal(measurements, count);
  for (const change of [() => cue.title = 'A different song', () => cue.reference = 'Verse 2', () => cue.subtitle = 'New credits',
    () => cue.stanzas = [{ id: 'a', lines: 'New words' }], () => cue.stanzas![0].lines += '\nAnother line',
    () => design.lyrics!.body!.align = 'right', () => design.lyrics!.title!.visible = false]) {
    change(); const next = cached(cue, design, 1728, 270); assert.notEqual(next, previous); previous = next;
  }
  assert.notEqual(cached(cue, design, 500, 200), previous);
});

test('all presets validate and malformed element or layout values are rejected', () => {
  for (const preset of LYRICS_PRESETS) assert.equal(LayerSchema.safeParse(layer(lyricsPreset(preset.id))).success, true);
  for (const lyrics of [{ metadataWidth: 99 }, { body: { fontSize: 0 } }, { title: { color: 'red' } }, { section: { fontFamily: 'Not a font' } }, { credits: { visible: 'yes' } }, { reference: {} }]) {
    assert.equal(LayerSchema.safeParse({ ...layer(), lyrics }).success, false);
  }
});

test('Lyrics design and fills survive station restart and export without changing committed outputs', async () => {
  const fs = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
  const { ProductionStore } = await import('../src/production-store.js');
  const { PortableStudioSchema } = await import('../src/production-data-transfer.js');
  const directory = await testTempDir('lumen-lyrics-persistence-');
  try {
    const store = new ProductionStore(directory); await store.init(); const id = store.get().scenes[0].id;
    let state = await store.command(0, { type: 'take', sceneId: id });
    state = await store.command(state.revision, { type: 'route', outputId: 'screen_main', sceneId: id });
    state.outputs[0].holdEdits = true; state = await store.save(state);
    const before = structuredClone(state);
    Object.assign(state.scenes[0].layers[0], lyricsPreset('ribbon'), { mediaBackground: { kind: 'image', url: 'media/backgrounds/art.png', fit: 'contain', dim: .3, loop: true, position: { x: 1, y: 0 } } });
    state = await store.save(state); assert.deepEqual(state.program, before.program); assert.deepEqual(state.outputs, before.outputs);
    const restarted = new ProductionStore(directory); await restarted.init(); assert.deepEqual(restarted.get().scenes, state.scenes);
    const portable = PortableStudioSchema.parse({ scenes: state.scenes, sources: state.sources, animationPresets: [] }); assert.deepEqual(portable.scenes, state.scenes);
    state = await store.command(state.revision, { type: 'take', sceneId: id }); assert.deepEqual(state.program, state.scenes[0]); assert.deepEqual(state.outputs, before.outputs);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
