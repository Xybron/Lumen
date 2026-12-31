import assert from 'node:assert/strict';
import test from 'node:test';
import { LayerSchema, initialProduction } from '../src/production-schema.js';
import { scriptureContent, scriptureStyle, scripturePreset, layoutScripture, createScriptureLayoutCache, type ScriptureStyle } from '../../frontend/src/lib/studio/scripture-design.js';
import type { Item } from '../../frontend/src/types';
import type { SceneLayer } from '../../shared/production.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
const item: Item = { id: 'cue_test', type: 'scripture', durationMs: 0, body: 'Go ye therefore, and teach all nations, baptizing them in the name of the Father, and of the Son, and of the Holy Ghost.', reference: 'Matthew 28:19–20 · KJV', subtitle: 'King James Version' };
const layer = (patch: Partial<SceneLayer> = {}): SceneLayer => ({ ...initialProduction().scenes[0].layers[0], ...scripturePreset('broadcast'), ...patch });
const measure = (text: string, style: ScriptureStyle) => text.length * style.fontSize * .55 + Math.max(0, text.length - 1) * (style.letterSpacing ?? 0);
const plain = (text: string) => text.replace(/\u00a0/gu, ' ');

test('reference formatting separates the Bible version, preserving numbered and multiword books', () => {
  for (const book of ['Matthew', '1 Corinthians', 'Song of Solomon', '1 Jean', '雅各書']) {
    const cue = { ...item, reference: `${book} 3:1–12 · NIV` };
    assert.equal(plain(scriptureContent(cue).reference), `${book} 3:1–12`);
    assert.equal(plain(scriptureContent(cue, 'split').reference), `3:1–12\n${book}`);
    assert.equal(scriptureContent(cue, 'numbers').reference, '3:1–12');
    assert.equal(scriptureContent(cue).version, 'NIV');
  }
  assert.equal(scriptureContent({ ...item, reference: 'Psalm 23' }).version, '');
  assert.equal(scriptureContent({ ...item, reference: 'Psalm 23' }, 'numbers').reference, 'Psalm 23');
  assert.equal(scriptureContent(item).attribution, item.subtitle);
});

test('short book names fit the split reference column and numbered books stay on one line', () => {
  const cite = (reference: string) => ({ ...item, reference }), nb = '\u00a0';
  assert.equal(scriptureContent(cite('Revelation 1:1 · NKJV'), 'split', 'short').reference, '1:1\nRev');
  assert.equal(scriptureContent(cite('1 Samuel 3:4–10 · NKJV'), 'split', 'short').reference, `3:4–10\n1${nb}Sam`);
  assert.equal(scriptureContent(cite('1 Samuel 3:4 · NKJV'), 'split').reference, `3:4\n1${nb}Samuel`);
  assert.equal(scriptureContent(cite('Song of Solomon 2:1 · KJV'), 'full', 'short').reference, 'Song 2:1');
  assert.equal(scriptureContent(cite('Psalms 23'), 'split', 'short').reference, 'Ps 23');
  assert.equal(scriptureContent(cite('2 thessalonians 3:3'), 'full', 'short').reference, `2${nb}Thess 3:3`);
  assert.equal(scriptureContent(cite('John 3:16 · KJV'), 'split', 'short').reference, '3:16\nJohn');
  assert.equal(scriptureContent(cite('1 Jean 3:1 · LSG'), 'split', 'short').reference, `3:1\n1${nb}Jean`);
  const reference = (cue: Item, patch: Partial<SceneLayer['scripture']> = {}, width = 900) => {
    const design = layer(); design.scripture = { ...design.scripture, ...patch };
    return layoutScripture(cue, design, width, 260, measure).blocks.find(block => block.key === 'reference')!;
  };
  assert.deepEqual(reference(cite('Revelation 1:1 · NKJV')).lines, ['1:1', 'Rev'], 'the split layout defaults to short names');
  assert.deepEqual(reference(cite('1 Thessalonians 5:16 · NKJV')).lines, ['5:16', `1${nb}Thess`]);
  assert.deepEqual(reference(cite('Revelation 1:1 · NKJV'), { layout: 'stack', referenceFormat: 'full' }).lines, ['Revelation 1:1']);
  // Full names shrink a little instead of splitting a word or a numbered book.
  for (const [cue, lines, width] of [['Revelation 1:1', ['1:1', 'Revelation'], 900], ['1 Samuel 3:4', ['3:4', `1${nb}Samuel`], 900],
    ['1 Thessalonians 5:16', ['5:16', `1${nb}Thessalonians`], 1400]] as const) {
    const block = reference(cite(`${cue} · NKJV`), { bookNames: 'full' }, width);
    assert.deepEqual(block.lines, lines);
    assert.ok(block.style.fontSize < 44 || width > 900, 'the 900px column needs smaller text, not a split word');
    assert.ok(block.lines.every(line => measure(line, block.style) <= block.width + .001));
  }
});

test('all visibility combinations fit independently and leave shared Scripture content untouched', () => {
  const copy = structuredClone(item), keys = ['body', 'reference', 'version', 'attribution'] as const;
  for (let mask = 0; mask < 16; mask++) {
    const design = layer();
    for (const [i, key] of keys.entries()) design.scripture![key] = { ...design.scripture![key], visible: !!(mask & 1 << i) };
    const layout = layoutScripture(item, design, 1920, 260, measure);
    for (const [i, key] of keys.entries()) assert.equal(layout.blocks.some(block => block.key === key), !!(mask & 1 << i));
    for (const block of layout.blocks) {
      assert.ok(block.x >= 0 && block.x + block.width <= 1920);
      assert.ok(block.y >= 0 && block.y + block.lines.length * block.lineHeight <= 260 + .001);
      assert.ok(block.lines.every(line => measure(line, block.style) <= block.width + .001));
    }
  }
  assert.deepEqual(item, copy);
});

test('a Bible’s copyright line stays off the screen until someone switches it on', () => {
  const plainLayer = { ...initialProduction().scenes[0].layers[0], scripture: {} };
  const designs = [plainLayer, ...(['broadcast', 'glass', 'minimal'] as const).map(preset => layer(scripturePreset(preset)))];
  for (const design of designs) {
    assert.equal(scriptureStyle(design, 'attribution').visible, false);
    assert.deepEqual(layoutScripture(item, design, 1920, 400, measure).blocks.filter(block => block.key === 'attribution'), []);
    // Switched on, it is the small line below the verse that it always was.
    const shown = structuredClone(design); shown.scripture!.attribution = { visible: true };
    const { blocks } = layoutScripture(item, shown, 1920, 400, measure), line = blocks.at(-1)!, body = scriptureStyle(shown, 'body');
    assert.equal(line.key, 'attribution'); assert.equal(line.lines.join(' '), item.subtitle);
    assert.equal(scriptureStyle(shown, 'attribution').fontSize, Math.max(12, body.fontSize * .3));
    assert.equal(line.style.fontWeight, 400); assert.equal(line.style.color, body.color); assert.equal(line.style.italic, false);
    assert.ok(blocks.filter(block => block.x === line.x).every(block => block === line || block.y < line.y), 'last in its column');
    assert.deepEqual(LayerSchema.parse(shown), shown, 'the station keeps the switch');
  }
  const styled = layer(); styled.scripture!.attribution = { visible: true, fontSize: 20, color: '#ffcc88', align: 'right' };
  const line = layoutScripture(item, styled, 1920, 400, measure).blocks.find(block => block.key === 'attribution')!;
  assert.equal(line.style.color, '#ffcc88'); assert.equal(line.style.align, 'right');
});

test('long text and narrow frames fit while independent fonts, colors and alignment survive', () => {
  const design = layer();
  design.scripture!.body = { fontFamily: 'georgia', fontSize: 64, color: '#ffcc88', align: 'right' };
  design.scripture!.version = { fontFamily: 'courier', fontSize: 20, color: '#aabbcc', align: 'left' };
  const cue = { ...item, body: 'LongUnbrokenScriptureText'.repeat(15) };
  for (const [w, h] of [[1920, 260], [500, 200], [150, 100]]) {
    const layout = layoutScripture(cue, design, w, h, measure);
    const body = layout.blocks.find(block => block.key === 'body')!;
    assert.equal(body.lines.join(''), cue.body);
    assert.equal(body.style.fontFamily, 'georgia'); assert.equal(body.style.color, '#ffcc88'); assert.equal(body.style.align, 'right');
    assert.equal(layout.blocks.find(block => block.key === 'version')!.style.fontFamily, 'courier');
    for (const block of layout.blocks) assert.ok(block.y + block.lines.length * block.lineHeight <= h + .001, `${w}×${h}: ${block.key}`);
  }
});

test('layout cache invalidates for new live content, formatting, independent style and geometry changes', () => {
  let measurements = 0;
  const cached = createScriptureLayoutCache((text, style) => { measurements++; return measure(text, style); });
  const design = layer(), cue = structuredClone(item);
  const first = cached(cue, design, 1920, 260), count = measurements;
  assert.equal(cached(cue, design, 1920, 260), first); assert.equal(measurements, count);
  cue.reference = 'John 3:16 · KJV';
  assert.notEqual(cached(cue, design, 1920, 260), first);
  const second = cached(cue, design, 1920, 260);
  design.scripture!.reference!.visible = false;
  assert.notEqual(cached(cue, design, 1920, 260), second);
  assert.notEqual(cached(cue, design, 1000, 260), cached(cue, design, 1920, 260));
});

test('schema round-trips new designs and fills, accepts old layers and rejects unsafe media / invalid settings', () => {
  for (const preset of ['broadcast', 'glass', 'minimal'] as const) {
    const value = layer(scripturePreset(preset));
    value.mediaBackground = { kind: 'video', url: 'media/backgrounds/test.webm', fit: 'fill', dim: .2, loop: true, position: { x: 1, y: 0 } };
    value.fillOpacity = .7;
    assert.deepEqual(LayerSchema.parse(value), value);
    const snapshot = structuredClone(value);
    value.scripture!.body!.color = '#112233';
    assert.notEqual(snapshot.scripture!.body!.color, value.scripture!.body!.color);
  }
  const legacy = initialProduction().scenes[0].layers[0];
  assert.deepEqual(LayerSchema.parse(legacy), legacy);
  assert.equal(scriptureStyle(legacy, 'body').fontSize, legacy.fontSize);
  for (const patch of [
    { fillOpacity: 1.1 }, { backgroundGradient: 'url(https://example.com/file)' },
    { scripture: { body: { fontSize: 500 } } }, { scripture: { referenceWidth: 0 } },
    { mediaBackground: { kind: 'image', url: 'https://example.com/image.png', fit: 'contain', dim: 0, loop: true } },
    { mediaBackground: { kind: 'image', url: 'media/backgrounds/test.png', fit: 'contain', dim: 0, loop: true, position: { x: -1, y: 0 } } },
  ]) assert.equal(LayerSchema.safeParse({ ...legacy, ...patch }).success, false);
});

test('Scripture design and media placement survive save/restart/export without altering committed outputs', async () => {
  const { default: fs } = await import('node:fs/promises');
  const { default: os } = await import('node:os');
  const { default: path } = await import('node:path');
  const { ProductionStore } = await import('../src/production-store.js');
  const { PortableStudioSchema } = await import('../src/production-data-transfer.js');
  const directory = await testTempDir('lumen-scripture-persistence-');
  try {
    const store = new ProductionStore(directory); await store.init();
    const id = store.get().scenes[0].id;
    let state = await store.command(0, { type: 'take', sceneId: id });
    state = await store.command(state.revision, { type: 'route', outputId: 'screen_main', sceneId: id });
    state.outputs[0].holdEdits = true; state = await store.save(state);
    const before = structuredClone(state);
    Object.assign(state.scenes[0].layers[0], scripturePreset('glass'), { mediaBackground: { kind: 'video', url: 'media/backgrounds/art.webm', fit: 'contain', dim: .3, loop: false, position: { x: 1, y: 0 } } });
    state = await store.save(state);
    assert.deepEqual(state.program, before.program); assert.deepEqual(state.outputs, before.outputs);
    const restarted = new ProductionStore(directory); await restarted.init();
    assert.deepEqual(restarted.get().scenes, state.scenes);
    const portable = PortableStudioSchema.parse({ scenes: state.scenes, sources: state.sources, animationPresets: [] });
    assert.deepEqual(portable.scenes[0], state.scenes[0]);
    state = await store.command(state.revision, { type: 'take', sceneId: id });
    assert.deepEqual(state.program, state.scenes[0]);
    assert.deepEqual(state.outputs, before.outputs);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
