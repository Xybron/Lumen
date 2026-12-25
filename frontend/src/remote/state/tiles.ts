import { multiviewCanvasSize, MULTIVIEW_COLUMNS as ACROSS, MULTIVIEW_TILE_HEIGHT as H, MULTIVIEW_TILE_WIDTH as W } from '../../../../shared/multiview-layout';

// Every scene arrives in one video, two across, in the station's order. Each tile on screen has a
// small canvas, and one loop cuts them all out of the newest frame. Nothing is drawn for tiles out
// of view, and nothing at all while the page is hidden, because then no frame callback comes.

/** After the list of scenes changed, the video may still have the old order under the new names. */
export const HOLD = 600;
interface Tile { id: string; near: boolean; painted: (() => void) | null }

export function createTilePainter(video: HTMLVideoElement, scenes: () => string[], now: () => number = () => performance.now()) {
  const tiles = new Map<HTMLCanvasElement, Tile>();
  let observer: IntersectionObserver | null = null, frame: number | undefined, hold = -Infinity, last = -Infinity, over = false;
  const byFrame = 'requestVideoFrameCallback' in video;

  function paint(only?: HTMLCanvasElement) {
    if (now() < hold) return;
    const ids = scenes(), size = multiviewCanvasSize(ids.length), scale = video.videoWidth / size.width;
    // A picture with another number of rows belongs to another list.
    if (!scale || Math.abs(video.videoHeight - size.height * scale) > 2) return;
    for (const [canvas, tile] of only ? [[only, tiles.get(only)!] as const] : tiles) {
      const at = tile.near ? ids.indexOf(tile.id) : -1;
      if (at < 0) continue;
      canvas.getContext('2d', { alpha: false })!.drawImage(video, at % ACROSS * W * scale, Math.floor(at / ACROSS) * H * scale, W * scale, H * scale, 0, 0, canvas.width, canvas.height);
      tile.painted?.(); tile.painted = null;
    }
  }
  function next() {
    if (over || frame !== undefined || ![...tiles.values()].some(tile => tile.near)) return;
    frame = byFrame ? video.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
  }
  function draw() {
    frame = undefined;
    if (byFrame || now() - last >= 110) { last = now(); paint(); }
    next();
  }
  return {
    /** Tiles inside `scroller` are drawn while they are in view, or nearly. */
    start(scroller: HTMLElement) {
      observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) { const tile = tiles.get(target as HTMLCanvasElement); if (tile) tile.near = isIntersecting; }
        next();
      }, { root: scroller, rootMargin: '160px 0px' });
      for (const [canvas, tile] of tiles) if (scroller.contains(canvas)) { tile.near = false; observer.observe(canvas); }
      next();
    },
    /** `painted` runs once, when the first picture of this scene is there. */
    add(canvas: HTMLCanvasElement, id: string, painted: () => void) {
      tiles.set(canvas, { id, near: true, painted });
      if (observer && canvas.closest('[data-tiles]')) { tiles.get(canvas)!.near = false; observer.observe(canvas); }
      paint(canvas); next();
    },
    remove(canvas: HTMLCanvasElement) { observer?.unobserve(canvas); tiles.delete(canvas); },
    /** The list of scenes changed: draw nothing until the new picture must be here. */
    changed() { hold = now() + HOLD; },
    stop() {
      over = true; observer?.disconnect(); tiles.clear();
      if (frame !== undefined) byFrame ? video.cancelVideoFrameCallback(frame) : cancelAnimationFrame(frame);
    },
  };
}
export type TilePainter = ReturnType<typeof createTilePainter>;
