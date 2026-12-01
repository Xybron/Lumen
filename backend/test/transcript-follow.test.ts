import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTranscriptFollow } from '../../frontend/src/composables/useTranscriptFollow.ts';

const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { ref, effectScope, nextTick } = require('vue');

test('transcript follows continuously, retargets new phrases, respects review and reduced motion', async () => {
  const keys = ['window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame'] as const;
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let sequence = 0, now = 0;
  const frames = new Map<number, (time: number) => void>();
  const media = new EventTarget() as EventTarget & { matches: boolean };
  media.matches = false;
  class Viewport extends EventTarget {
    clientHeight = 300; scrollHeight = 1300; value = 0;
    get scrollTop() { return this.value; }
    set scrollTop(value: number) { this.value = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); }
    getBoundingClientRect() { return { right: 400 }; }
  }
  const viewport = new Viewport(), element = ref(viewport), following = ref(true), active = ref(true);
  const scope = effectScope();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { matchMedia: () => media } });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, value: (fn: (time: number) => void) => { frames.set(++sequence, fn); return sequence; } });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: (id: number) => frames.delete(id) });
  const step = () => {
    now += 16;
    const callbacks = [...frames.values()]; frames.clear();
    for (const fn of callbacks) fn(now);
    viewport.dispatchEvent(new Event('scroll'));
    return viewport.scrollTop;
  };
  try {
    const follow = scope.run(() => useTranscriptFollow(element, following, active))!;
    assert.equal(viewport.scrollTop, 1000, 'Opening starts at the latest passage');
    viewport.scrollHeight += 200;
    await follow.contentChanged();
    assert.equal(viewport.scrollTop, 1000, 'New text does not snap immediately');
    const positions = Array.from({ length: 5 }, step);
    assert.ok(positions.every((value, index) => value > (positions[index - 1] ?? 1000) && value < 1200));
    assert.equal(following.value, true, 'Animation scroll events do not disable follow');
    viewport.scrollHeight += 100;
    await follow.contentChanged();
    const before = viewport.scrollTop;
    step();
    assert.ok(viewport.scrollTop > before && viewport.scrollTop < 1300, 'New target continues from current visual position');
    for (let i = 0; i < 70; i++) step();
    assert.equal(viewport.scrollTop, 1300);

    viewport.scrollHeight += 200; await follow.contentChanged(); step();
    viewport.dispatchEvent(new Event('wheel'));
    viewport.scrollTop -= 180; viewport.dispatchEvent(new Event('scroll'));
    const reviewTop = viewport.scrollTop;
    await follow.contentChanged();
    for (let i = 0; i < 30; i++) step();
    assert.equal(viewport.scrollTop, reviewTop, 'Manual review cancels motion and new text cannot pull it away');
    assert.equal(following.value, false);
    await follow.resume(); step();
    assert.ok(viewport.scrollTop > reviewTop && viewport.scrollTop < 1500, 'Resume smoothly returns to latest');

    media.matches = true; media.dispatchEvent(new Event('change'));
    assert.equal(viewport.scrollTop, 1500, 'Reduced motion immediately settles an existing animation');
    viewport.scrollHeight += 100; await follow.contentChanged();
    assert.equal(viewport.scrollTop, 1600, 'Reduced motion follows without animation');
    media.matches = false;
    viewport.scrollHeight += 200; await follow.contentChanged();
    assert.ok(frames.size > 0);
    active.value = false; await nextTick();
    assert.equal(frames.size, 0, 'Hidden workspace stops animation work');
    scope.stop(); assert.equal(frames.size, 0);
  } finally {
    scope.stop();
    for (const key of keys) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
});
