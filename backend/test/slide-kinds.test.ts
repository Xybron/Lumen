import assert from 'node:assert/strict';
import test from 'node:test';
import { hasWords, isMediaSlide, mediaKind, pictureBackground, slideKind, startingBackground, switchSlideKind, type KeptSlideKinds } from '../../frontend/src/lib/slide-kinds';
import type { Background, Item, ItemType } from '../../frontend/src/types';

const picture = (patch: Partial<Background> = {}): Background => ({ kind: 'image', src: 'media/backgrounds/a.png', fit: 'contain', overlayOpacity: 0, ...patch });
const film: Background = { kind: 'video', src: 'media/backgrounds/a.mp4', fit: 'cover', overlayOpacity: .5, loop: true, muted: true, volume: .4 };
const slide = (type: ItemType, patch: Partial<Item> = {}): Item => ({ id: 'one', type, title: 'One', durationMs: 30000, ...patch });
/** Goes through kinds the way the slide window does. */
function through(item: Item, ...kinds: ItemType[]) { const kept: KeptSlideKinds = {}, current = structuredClone(item); for (const kind of kinds) Object.assign(current, switchSlideKind(current, kind, kept)); return current; }

test('images and videos are one kind of slide, and older kinds keep their own', () => {
  assert.deepEqual((['image', 'video', 'prayer', 'prayer-sub', 'text', 'lyrics', 'section'] as const).map(slideKind), ['image', 'image', 'prayer', 'prayer', 'text', 'lyrics', 'section']);
  assert.deepEqual((['text', 'notes', 'image', 'video', 'section'] as const).map(hasWords), [true, true, false, false, false]);
  assert.deepEqual(['a.PNG', 'b.webm', 'c.pdf'].map(mediaKind), ['image', 'video', null]);
  assert.equal(startingBackground('image'), undefined); assert.equal(startingBackground('prayer')?.kind, 'color'); assert.equal(startingBackground('text')?.kind, 'gradient');
});

test('a chosen file is shown as it is on a media slide and stays readable behind words', () => {
  assert.deepEqual(pictureBackground('b.png', 'image', 'image', picture({ overlayOpacity: .6 })), { kind: 'image', src: 'b.png', fit: 'contain', overlayOpacity: 0 });
  assert.equal(pictureBackground('b.png', 'image', 'text', startingBackground('text')).overlayOpacity, .35, 'a colour before it says nothing about pictures');
  assert.deepEqual(pictureBackground('b.png', 'image', 'text', picture({ overlayOpacity: .6 })), { kind: 'image', src: 'b.png', fit: 'contain', overlayOpacity: .6 });
  assert.deepEqual(pictureBackground('b.mp4', 'video', 'video'), { kind: 'video', src: 'b.mp4', fit: 'cover', overlayOpacity: 0, loop: false, muted: false, volume: 1 }, 'a new video plays once, with its sound');
  assert.deepEqual(pictureBackground('b.mp4', 'video', 'text', film), { ...film, src: 'b.mp4' });
});

test('looking at other kinds and coming back loses nothing', () => {
  const page = { type: 'powerpoint' as const, sourceName: 'Sunday.pptx', page: 2, totalPages: 5 };
  for (const item of [
    slide('text', { background: startingBackground('text') }), slide('prayer', { background: picture({ overlayOpacity: .5 }) }), slide('text', { background: film }), slide('notes', { background: film }),
    slide('image', { background: picture() }), slide('image', { background: picture(), document: page }), slide('video', { background: { ...film, overlayOpacity: 0 } }), slide('image'),
  ]) {
    const kind = slideKind(item.type), others = (['prayer', 'text', 'image', 'notes'] as const).filter(other => other !== kind);
    for (const other of others) assert.deepEqual(through(item, other, kind), { document: undefined, background: undefined, ...item }, `${item.type} by way of ${other}`);
    assert.deepEqual(through(item, ...others, ...others.toReversed(), kind), { document: undefined, background: undefined, ...item }, `${item.type} by way of every kind`);
  }
});

test('a file chosen as media stays behind the words, and an imported page is then no longer that page', () => {
  const words = through(slide('image', { background: picture(), document: { type: 'pdf', sourceName: 'Sunday.pdf', page: 1, totalPages: 3 } }), 'text');
  assert.deepEqual(words, slide('text', { background: picture({ overlayOpacity: .35 }), document: undefined }));
  assert.equal(isMediaSlide(through(slide('text', { background: film }), 'image').type), true);
  assert.deepEqual(through(slide('text', { background: film }), 'image').background, { ...film, overlayOpacity: 0 }, 'a video behind words becomes the slide, undarkened');
});
