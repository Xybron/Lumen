import test from 'node:test';
import assert from 'node:assert/strict';
import { carriedLook, changeLook, isSet, lookValues, nearestStep, resetLook, settableTexts, shareLook, slideFonts, slideTexts } from '../../frontend/src/lib/slide-text.js';
import { savedFont, settingsFont, startingLook } from '../../frontend/src/lib/slide-start.js';
import { layoutPresentationText } from '../../frontend/src/lib/presentation-slide.js';
import { TypographySchema } from '../src/schema.js';
import type { Item, Settings, Typography } from '../../frontend/src/types.js';

const slide = (patch: Partial<Item> = {}): Item => ({ id: 's1', type: 'text', layout: 'general', title: 'Walk in wisdom', body: 'Give thanks to the Lord', reference: 'Psalm 107:1', durationMs: 0, ...patch });
const text = (item: Item, role: string) => slideTexts(item, '4a').find(entry => entry.role === role)!;
const settings = (patch: Partial<Settings> = {}) => ({ fontFamily: 'Inter', globalFontScale: 1, ...patch }) as Settings;
const types = ['text', 'notes', 'prayer', 'prayer-sub', 'lyrics', 'announcement'] as const, layouts = [undefined, 'general', 'statement', 'quote', 'key-points'] as const;

test('one size for all texts keeps their proportions, on every kind of slide', () => {
  for (const type of types) for (const layout of layouts) for (const size of [undefined, 'sm', '2xl'] as const) for (const pixels of [24, 61, 180]) {
    const item = slide({ type, layout, ...(size && { typography: { size } }) }), name = `${type} ${layout} ${size} ${pixels}`;
    const before = slideTexts(item, '4a'), factor = pixels / Math.max(...before.map(entry => entry.fontSize));
    const next = changeLook(item, 'all', { fontSize: pixels }, '4a'), after = slideTexts({ ...item, typography: next }, '4a');
    assert.equal(after.length, before.length, name);
    after.forEach((entry, index) => assert.ok(Math.abs(entry.fontSize - before[index].fontSize * factor) <= .11, `${name}: ${entry.role} is ${entry.fontSize}`));
    assert.ok(Math.abs(Math.max(...after.map(entry => entry.fontSize)) - pixels) <= .11, name);
    assert.deepEqual(TypographySchema.parse(next), next, `${name} can be saved`);
    assert.ok(next.size && ['sm', 'md', 'lg', 'xl', '2xl'].includes(next.size), 'an older Lumen shows its nearest step');
  }
});

test('a single text can be set apart, and a setting for all texts takes that back', () => {
  let item = slide();
  const body = text(item, 'body');
  item = { ...item, typography: changeLook(item, 'title', { fontFamily: 'playfair-display', fontSize: 140, color: '#ffee00' }) };
  assert.deepEqual([text(item, 'title').fontFamily, text(item, 'title').fontSize, text(item, 'title').color], ['playfair-display', 140, '#ffee00']);
  assert.deepEqual(text(item, 'body'), body, 'the other texts stay as they were');
  item = { ...item, typography: changeLook(item, 'all', { fontFamily: 'lora' }) };
  for (const role of ['title', 'body', 'reference']) assert.equal(text(item, role).fontFamily, 'lora', role);
  assert.equal(text(item, 'title').fontSize, 140, 'what was not changed for all stays with the text');
  item = { ...item, typography: resetLook(item, 'title') };
  assert.equal(text(item, 'title').fontSize, 60); assert.equal(text(item, 'title').fontFamily, 'lora');
  assert.deepEqual(resetLook(item, 'all'), {});
});

test('aligned texts share one edge, a list stays indented, and older slides do not move', () => {
  const ctx = { font: '', measureText: (words: string) => ({ width: words.length * 10 }) } as unknown as CanvasRenderingContext2D;
  const edges = (item: Item) => Object.fromEntries(layoutPresentationText(ctx, item, { prayerLabel: '4a' }).map(block => [block.role, block.x]));
  const older = slide({ typography: { size: 'lg', align: 'left', weight: 500 } });
  assert.deepEqual(edges(older), { title: 128, body: 210, reference: 128 }, 'as Lumen 1.1.31 draws it');
  assert.deepEqual(edges({ ...older, typography: changeLook(older, 'all', { fontFamily: 'montserrat' }) }), edges(older), 'another font moves nothing');
  const aligned = (item: Item, align: 'left' | 'right') => edges({ ...item, typography: changeLook(item, 'all', { align }, '4a') });
  assert.deepEqual(aligned(older, 'left'), { title: 128, body: 128, reference: 128 });
  assert.deepEqual(aligned(slide({ type: 'prayer' }), 'right'), { label: 1792, title: 1792, body: 1792, reference: 1792 });
  assert.deepEqual(aligned(slide({ layout: 'key-points' }), 'left'), { title: 128, body: 210, reference: 128 });
  assert.deepEqual(TypographySchema.parse(changeLook(older, 'body', { align: 'left' })), { size: 'lg', align: 'left', weight: 500, lineUp: true, body: { align: 'left' } });
});

test('changing a look never changes the slide it came from, and leaves nothing empty behind', () => {
  const typography: Typography = { size: 'xl', title: { color: '#ffee00' } }, item = slide({ typography }), before = structuredClone(item);
  const next = changeLook(item, 'all', { color: '#ffffff' });
  assert.deepEqual(item, before); assert.deepEqual(next, { size: 'xl', color: '#ffffff' });
  assert.equal(changeLook(item, 'all', { fontWeight: 800 }).weight, 800, 'an older Lumen shows the weight of the title');
  assert.equal(changeLook(item, 'title', { fontWeight: 300 }).weight, 300); assert.equal(changeLook(item, 'body', { fontWeight: 300 }).weight, undefined);
});

test('the panel shows a value only where all chosen texts share it', () => {
  const values = lookValues(slideTexts(slide()));
  assert.equal(values.fontFamily, 'inter'); assert.equal(values.fontSize, 60); assert.equal(values.align, 'center');
  assert.equal(values.color, null, 'the reference has a color of its own'); assert.equal(values.lineHeight, null);
  const item = slide({ typography: { italic: true, title: { lineHeight: 1 } } });
  assert.equal(lookValues(slideTexts(item)).italic, true);
  assert.equal(isSet(item.typography, 'lineHeight'), true); assert.equal(isSet(item.typography, 'letterSpacing'), false); assert.equal(isSet({ size: 'xl' }, 'fontSize'), false); assert.equal(isSet({ scale: 1.2 }, 'fontSize'), true);
});

test('titles are set tight in plain fonts only: other letters keep the distance they were drawn for', () => {
  const spacing = (look: Typography['title'] & object) => text(slide({ typography: { title: { fontSize: 100, ...look } } }), 'title').letterSpacing;
  for (const fontFamily of [undefined, 'inter', 'montserrat', 'georgia', 'from-a-later-lumen']) assert.equal(spacing({ fontFamily }), -2.5, fontFamily);
  for (const fontFamily of ['great-vibes', 'caveat', 'playfair-display', 'bebas-neue', 'bungee']) assert.equal(spacing({ fontFamily }), 0, fontFamily);
  assert.equal(spacing({ fontFamily: 'great-vibes', letterSpacing: -2 }), -2, 'unless someone chose another one');
});

test('a slide without words can already be given a look', () => {
  const item = slide({ title: '', body: '', reference: '' });
  assert.equal(slideTexts(item).length, 0); assert.deepEqual(settableTexts(item).map(entry => entry.role), ['title']);
  const next = changeLook(item, 'all', { fontSize: 90 });
  assert.equal(next.scale, 1.5); assert.equal(next.size, '2xl'); assert.equal(text({ ...item, title: 'Welcome', typography: next }, 'title').fontSize, 90);
  assert.equal(nearestStep(1), 'lg'); assert.equal(nearestStep(.5), 'sm'); assert.equal(nearestStep(9), '2xl');
});

test('a new slide looks like the ones before it, without the sizes that suited their words', () => {
  const styled = slide({ typography: { size: 'xl', scale: 1.2, fontFamily: 'lora', title: { fontSize: 140 }, body: { fontSize: 40, italic: true } } });
  const video = { id: 'v', type: 'video', durationMs: 0 } as Item;
  assert.deepEqual(carriedLook([slide(), styled, video]), { size: 'xl', scale: 1.2, fontFamily: 'lora', body: { italic: true } });
  assert.equal(carriedLook([styled, slide({ typography: { size: 'xl', align: 'left', weight: 700 } })]), undefined, 'the last slide with words decides');
  assert.equal(carriedLook([]), undefined); assert.equal(carriedLook([video]), undefined);
  const older = { size: 'lg', align: 'center', weight: 500 } as const, left = changeLook(slide({ typography: older }), 'all', { align: 'left' });
  assert.deepEqual(carriedLook([slide({ typography: left })]), { ...older, align: 'left', lineUp: true }, 'the alignment alone counts too');
  assert.equal(carriedLook([slide({ type: 'notes', typography: left })]), undefined, 'every note starts on the left');
  assert.deepEqual(startingLook(settings(), [slide(), styled]), { size: 'xl', scale: 1.2, fontFamily: 'lora', body: { italic: true } });
});

test('the presentation defaults decide how the first slide looks', () => {
  assert.deepEqual(startingLook(settings()), { size: 'lg', align: 'center', weight: 500 }, 'the same as before the font library');
  assert.deepEqual(startingLook(settings({ fontFamily: 'Georgia', globalFontScale: 1.25 })), { size: 'xl', align: 'center', weight: 500, fontFamily: 'georgia', scale: 1.25 });
  assert.equal(startingLook(settings(), [], { align: 'left' }).align, 'left');
  for (const name of ['Inter', 'system-ui', 'Georgia', 'JetBrains Mono']) assert.equal(savedFont(settingsFont(name)), name, 'an older Lumen reads the name it wrote');
  assert.equal(savedFont('lora'), 'lora'); assert.equal(settingsFont('lora'), 'lora'); assert.equal(settingsFont('Comic Sans'), 'inter');
});

test('a look for all slides reaches every slide with words, each with its own copy', () => {
  const slides = [slide(), { id: 'v', type: 'video', durationMs: 0 } as Item, slide({ type: 'prayer' })], look: Typography = { fontFamily: 'lora', title: { fontSize: 90 } };
  shareLook(slides, look); look.title!.fontSize = 10;
  assert.deepEqual(slides.map(item => item.typography), [{ fontFamily: 'lora', title: { fontSize: 90 } }, undefined, { fontFamily: 'lora', title: { fontSize: 90 } }]);
  assert.notStrictEqual(slides[0].typography, slides[2].typography);
});

test('only slides with a chosen font wait for one', () => {
  assert.deepEqual(slideFonts(slide()), []); assert.deepEqual(slideFonts(slide({ typography: { size: 'xl', weight: 700 } })), []);
  assert.deepEqual(slideFonts(slide({ typography: { title: { fontFamily: 'lora', fontWeight: 700 } } })).map(use => [use.id, use.weight]), [['lora', 700], ['inter', 500], ['inter', 500]]);
  assert.ok(slideFonts(slide({ typography: { italic: true } })).every(use => use.italic), 'slanted Inter is a file of its own');
});
