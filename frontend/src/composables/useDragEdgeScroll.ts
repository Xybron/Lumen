import { onBeforeUnmount, onDeactivated } from 'vue';

// One animation loop owns scrolling while Sortable owns the drag. In fallback
// mode Sortable also recalculates the drop target under a stationary pointer.
export function useDragEdgeScroll() {
  let container: HTMLElement | null = null, frame = 0, previous = 0;
  let pointer: { x: number; y: number } | null = null, vx = 0, vy = 0;
  function track(event: MouseEvent | TouchEvent) {
    const point = 'touches' in event ? event.touches[0] : event;
    pointer = point ? { x: point.clientX, y: point.clientY } : null;
  }
  function leave(event: MouseEvent) { if (!event.relatedTarget) pointer = null; }
  function speed(position: number, start: number, end: number) {
    const edge = Math.min(72, (end - start) / 3);
    if (position < start || position > end || edge <= 0) return 0;
    if (position < start + edge) return -640 * ((start + edge - position) / edge) ** 2;
    if (position > end - edge) return 640 * ((position - end + edge) / edge) ** 2;
    return 0;
  }
  function tick(now: number) {
    if (!container) return;
    const dt = Math.min((now - (previous || now)) / 1000, .032);
    previous = now;
    const rect = container.getBoundingClientRect();
    const inside = pointer && pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
    const targetX = inside && container.scrollWidth > container.clientWidth ? speed(pointer!.x, Math.max(0, rect.left), Math.min(innerWidth, rect.right)) : 0;
    const targetY = inside && container.scrollHeight > container.clientHeight ? speed(pointer!.y, Math.max(0, rect.top), Math.min(innerHeight, rect.bottom)) : 0;
    const ease = 1 - Math.exp(-dt * 18);
    vx = targetX ? vx + (targetX - vx) * ease : 0;
    vy = targetY ? vy + (targetY - vy) * ease : 0;
    container.scrollLeft += vx * dt;
    container.scrollTop += vy * dt;
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = previous = vx = vy = 0;
    pointer = container = null;
    document.removeEventListener('pointermove', track, true);
    document.removeEventListener('touchmove', track, true);
    document.removeEventListener('dragover', track, true);
    document.removeEventListener('mouseout', leave);
    window.removeEventListener('blur', stop);
  }
  function start(element: HTMLElement, event?: MouseEvent | TouchEvent) {
    stop(); container = element;
    if (event) track(event);
    document.addEventListener('pointermove', track, { capture: true, passive: true });
    document.addEventListener('touchmove', track, { capture: true, passive: true });
    document.addEventListener('dragover', track, { capture: true, passive: true });
    document.addEventListener('mouseout', leave);
    window.addEventListener('blur', stop);
    frame = requestAnimationFrame(tick);
  }
  onDeactivated(stop);
  onBeforeUnmount(stop);
  return { start, stop };
}
