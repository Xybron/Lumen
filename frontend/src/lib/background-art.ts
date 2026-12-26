import { backgroundPresets } from './background-presets';
import { drawPresentationGradient } from './presentation-slide';

// The pictures behind the built-in backgrounds of scenes, slides and timers.
// A saved background holds only its gradient (see background-presets.ts), which
// is also what shows until the picture is ready or if it cannot be loaded. The
// fill of a single layer never uses these: it stays the plain gradient.
const names = new Map(backgroundPresets.flatMap(preset => preset.gradient && preset.art ? [[preset.gradient, preset.art] as const] : []));
const path = (name: string, small = false) => `/backgrounds/${small ? 'small/' : ''}${name}.jpg`;

/** Below this many screen pixels the 480 px thumbnail is sharp enough. */
export const SMALL_BACKGROUND = 560;
/** A CSS `background` for a scene, slide or timer. Anything that is not a built-in background comes back as it is. */
export function backgroundCss(gradient: string | null | undefined, small = false): string | undefined {
  const name = gradient ? names.get(gradient) : undefined;
  return name ? `url("${path(name, small)}") center / cover no-repeat, ${gradient}` : gradient || undefined;
}

interface Picture { bitmap?: ImageBitmap; loading: boolean; usedAt: number; retryAt: number }
// A decoded picture takes about 8 MB. The station's own scenes stay decoded, so
// a Take starts on the picture; any other goes when it has not been drawn for a
// while, never by count, or a full Multiview would decode the same ones forever.
const KEEP = 12, IDLE_MS = 30_000, RETRY_MS = 5_000;
const pictures = new Map<string, Picture>(), listeners = new Set<() => void>();
let kept = new Set<string>();

function release() {
  const now = performance.now();
  for (const [name, picture] of pictures) {
    if (kept.has(name) || picture.loading || now - picture.usedAt < IDLE_MS) continue;
    picture.bitmap?.close(); pictures.delete(name);
  }
}
async function load(name: string, picture: Picture) {
  picture.loading = true;
  try {
    const response = await fetch(path(name));
    if (!response.ok) throw new Error(`${response.status}`);
    picture.bitmap = await createImageBitmap(await response.blob());
  } catch { picture.retryAt = performance.now() + RETRY_MS; }
  picture.loading = false;
  release();
  if (picture.bitmap) for (const listener of listeners) listener();
}
function pictureFor(name: string) {
  if (typeof createImageBitmap !== 'function') return undefined;
  const now = performance.now();
  let picture = pictures.get(name);
  if (!picture) pictures.set(name, picture = { loading: false, usedAt: now, retryAt: 0 });
  picture.usedAt = now;
  if (!picture.bitmap && !picture.loading && now >= picture.retryAt) void load(name, picture);
  return picture.bitmap;
}

/** For a canvas that paints only on demand: called when a picture is ready. Returns the way to stop. */
export function onBackgroundReady(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** Decode these ahead of time and keep them, the most important first. */
export function keepBackgrounds(gradients: Iterable<string | null | undefined>) {
  const next = new Set<string>();
  for (const gradient of gradients) {
    const name = gradient ? names.get(gradient) : undefined;
    if (name) next.add(name);
    if (next.size === KEEP) break;
  }
  kept = next;
  for (const name of kept) pictureFor(name);
  release();
}

/** Fill a canvas area with a saved background: its picture, or else its gradient. */
export function drawBackground(ctx: CanvasRenderingContext2D, gradient: string | undefined, width: number, height: number): boolean {
  const name = gradient ? names.get(gradient) : undefined, image = name ? pictureFor(name) : undefined;
  if (!image) return drawPresentationGradient(ctx, gradient, width, height);
  // Cover the area from the middle of the picture, as `center / cover` does.
  const scale = Math.max(width / image.width, height / image.height), w = width / scale, h = height / scale;
  ctx.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, 0, width, height);
  return true;
}
