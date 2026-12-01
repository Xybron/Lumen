import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import { gsap } from 'gsap';
import Lenis from 'lenis';

/** Welcome-only motion. Nothing is attached to the production render loop. */
export function useWelcomeMotion(root: Ref<HTMLElement | null>, layout: Ref<HTMLElement | null>, art: Ref<HTMLElement | null>, card: Ref<HTMLElement | null>, step: Ref<string>) {
  let dispose = () => {}, reveal = () => {}, preferences: MediaQueryList | undefined;
  let disposed = false;
  function setup() {
    dispose();
    const shell = root.value, content = layout.value, image = art.value;
    if (!shell || !content || !image || preferences?.matches || disposed) return;
    const events = new AbortController();
    let lenis: Lenis | undefined, ticking = false;
    const tick = (seconds: number) => { lenis?.raf(seconds * 1000); if (!lenis?.isScrolling) stopTick(); };
    function stopTick() { if (ticking) { gsap.ticker.remove(tick); ticking = false; } }
    const beginTick = () => { if (!ticking && !document.hidden) { ticking = true; gsap.ticker.add(tick); } };
    // Native touch and keyboard behavior; one wheel-smoothing implementation.
    if (matchMedia('(pointer: fine)').matches) {
      lenis = new Lenis({ wrapper: shell, content, eventsTarget: shell, autoRaf: false, smoothWheel: true, syncTouch: false, duration: .8 });
      shell.addEventListener('wheel', beginTick, { passive: true, signal: events.signal });
    }
    const context = gsap.context(() => {}, shell);
    const opening = gsap.fromTo(image, { scale: 1.075 }, { scale: 1.02, duration: 2.4, ease: 'power2.out' });
    const x = gsap.quickTo(image, 'x', { duration: 1.2, ease: 'power2.out' });
    const y = gsap.quickTo(image, 'y', { duration: 1.2, ease: 'power2.out' });
    let active = true;
    if (matchMedia('(pointer: fine)').matches) {
      shell.addEventListener('pointermove', event => {
        if (!active || event.pointerType !== 'mouse') return;
        x((event.clientX / window.innerWidth - .5) * 18);
        y((event.clientY / window.innerHeight - .5) * 12);
      }, { passive: true, signal: events.signal });
      shell.addEventListener('pointerleave', () => { x(0); y(0); }, { signal: events.signal });
    }
    const pause = () => { active = false; opening.pause(); x.tween.pause(); y.tween.pause(); stopTick(); lenis?.stop(); };
    const resume = () => { if (document.hidden) return; active = true; opening.resume(); lenis?.start(); };
    window.addEventListener('blur', pause, { signal: events.signal });
    window.addEventListener('focus', resume, { signal: events.signal });
    document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume(), { signal: events.signal });
    reveal = () => context.add(() => {
      const panel = card.value;
      if (!panel) return;
      const words = panel.querySelectorAll('.welcome-title-word');
      // The default DOM and every animation frame retain readable controls.
      if (words.length) gsap.fromTo(words, { y: 22, opacity: .76 }, { y: 0, opacity: 1, duration: 1.1, stagger: .09, ease: 'power3.out', clearProps: 'transform,opacity' });
      else gsap.fromTo(panel, { y: 12, opacity: .9 }, { y: 0, opacity: 1, duration: .45, ease: 'power2.out', clearProps: 'transform,opacity' });
      lenis?.resize();
    });
    reveal();
    dispose = () => {
      events.abort(); stopTick(); lenis?.destroy(); opening.kill(); x.tween.kill(); y.tween.kill(); context.revert();
      gsap.set(image, { clearProps: 'transform' }); reveal = () => {};
    };
  }
  onMounted(() => { preferences = matchMedia('(prefers-reduced-motion: reduce)'); preferences.addEventListener('change', setup); setup(); });
  watch(step, async () => { await nextTick(); if (!disposed) reveal(); });
  onBeforeUnmount(() => { disposed = true; preferences?.removeEventListener('change', setup); dispose(); });
}
