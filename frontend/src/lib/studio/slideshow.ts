import type {
  LayerMediaFrame,
  SlideshowCaptionPosition,
  SlideshowConfig,
  SlideshowFitMode,
  SlideshowIntensity,
  SlideshowMotion,
  SlideshowScrim,
  SlideshowSlide,
  StudioSource,
} from '../../../../shared/production';
import { mediaAssetUrl } from './media-library';

export const DEFAULT_SLIDESHOW_DURATION_MS = 9000;
export const DEFAULT_SLIDESHOW_TRANSITION_MS = 2000;

export function createDefaultSlideshowConfig(slides: SlideshowSlide[] = []): SlideshowConfig {
  return {
    slides,
    durationMs: DEFAULT_SLIDESHOW_DURATION_MS,
    transitionMs: DEFAULT_SLIDESHOW_TRANSITION_MS,
    motion: 'apple-grow',
    intensity: 'cinematic',
    scrim: 'subtle',
    fitMode: 'blur-backdrop',
    showCaptions: true,
    captionPosition: 'bottom-left',
    showProgress: false,
    shuffle: false,
  };
}

/** Returns a plain, non-Proxy deep copy safe for structuredClone and API serialization. */
export function cloneSlideshowConfig(config: SlideshowConfig): SlideshowConfig {
  return {
    slides: config.slides.map(slide => ({
      id: slide.id,
      url: slide.url,
      ...(slide.eyebrow ? { eyebrow: slide.eyebrow } : {}),
      ...(slide.title ? { title: slide.title } : {}),
      ...(slide.subtitle ? { subtitle: slide.subtitle } : {}),
    })),
    durationMs: config.durationMs,
    transitionMs: config.transitionMs,
    motion: config.motion,
    intensity: config.intensity,
    scrim: config.scrim,
    fitMode: config.fitMode,
    showCaptions: config.showCaptions,
    captionPosition: config.captionPosition,
    showProgress: config.showProgress,
    shuffle: config.shuffle,
  };
}

export function effectiveTransitionMs(config: Pick<SlideshowConfig, 'durationMs' | 'transitionMs'>): number {
  const maxFade = Math.max(200, Math.floor(config.durationMs * 0.65));
  return Math.max(200, Math.min(config.transitionMs, maxFade));
}

export interface SlideTransform {
  scale: number;
  offsetXFraction: number;
  offsetYFraction: number;
}

const INTENSITY_SCALE: Record<SlideshowIntensity, number> = {
  subtle: 0.055,
  cinematic: 0.095,
  bold: 0.145,
};

// Curated gentle drift vectors so consecutive slides feel varied and alive.
const DRIFT_VECTORS: readonly [number, number][] = [
  [0.75, -0.45],
  [-0.7, 0.45],
  [0.25, -0.75],
  [-0.75, -0.35],
  [0.65, 0.5],
  [-0.35, 0.72],
];

export function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

export function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

/**
 * Computes continuous Ken Burns scale and pan fractions.
 * Drift magnitude stays strictly inside the current scale's overscan margin so
 * cover-fitted images never reveal black edges at any point from progress 0..1.
 */
export function computeSlideTransform(
  motion: SlideshowMotion,
  intensity: SlideshowIntensity,
  progress: number,
  slideIndex: number,
): SlideTransform {
  const p = Math.max(0, Math.min(1, progress));
  const delta = INTENSITY_SCALE[intensity] ?? INTENSITY_SCALE.cinematic;
  const [vx, vy] = DRIFT_VECTORS[Math.abs(slideIndex) % DRIFT_VECTORS.length];

  if (motion === 'none') {
    return { scale: 1, offsetXFraction: 0, offsetYFraction: 0 };
  }
  if (motion === 'grow') {
    return { scale: 1 + delta * p, offsetXFraction: 0, offsetYFraction: 0 };
  }
  if (motion === 'apple-grow') {
    const scale = 1 + delta * p;
    // Start centered at scale=1.0 and drift smoothly outward as scale increases.
    const margin = (scale - 1) * 0.34;
    return { scale, offsetXFraction: vx * margin, offsetYFraction: vy * margin };
  }
  if (motion === 'pull-out') {
    const scale = 1 + delta * (1 - p);
    const margin = (scale - 1) * 0.34;
    return { scale, offsetXFraction: -vx * margin, offsetYFraction: -vy * margin };
  }
  // 'drift': subtle constant overscan with smooth linear glide across the frame.
  const scale = 1 + delta * 0.85;
  const margin = (scale - 1) * 0.34;
  const glide = (p - 0.5) * 2;
  return { scale, offsetXFraction: vx * margin * glide, offsetYFraction: vy * margin * glide };
}

/**
 * Automatically applies a lush blurred backdrop when a square/portrait graphic
 * (such as an Instagram or WhatsApp church flyer) is shown inside a 16:9 box.
 * Standard 16:9 photos fill the frame full-bleed without needing mode toggles.
 */
export function shouldUseBlurBackdrop(
  fitMode: SlideshowFitMode,
  imgW: number,
  imgH: number,
  boxW: number,
  boxH: number,
): boolean {
  if (fitMode !== 'blur-backdrop') return false;
  if (imgW <= 0 || imgH <= 0 || boxW <= 0 || boxH <= 0) return false;
  const imgAspect = imgW / imgH;
  const boxAspect = boxW / boxH;
  return Math.abs(imgAspect - boxAspect) / boxAspect > 0.16;
}

export interface SlideshowFrameState {
  current: SlideshowSlide;
  currentIndex: number;
  currentAgeMs: number;
  previous: SlideshowSlide | null;
  previousIndex: number;
  previousAgeMs: number;
  fadeProgress: number;
  slideProgress: number;
  isCrossfading: boolean;
  preloadUrls: string[];
}

function deterministicShuffle(ids: string[], seed: number, keepFirst?: string): string[] {
  const rest = keepFirst ? ids.filter(id => id !== keepFirst) : [...ids];
  let s = (seed * 1664525 + 1013904223) >>> 0;
  for (let i = rest.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return keepFirst && ids.includes(keepFirst) ? [keepFirst, ...rest] : rest;
}

/**
 * Live-safe per-source slideshow clock & transition tracker.
 * Runs identically in the Studio compositor, DOM design canvas, and unit tests.
 */
export class SlideshowPlayer {
  private order: string[] = [];
  private currentId = '';
  private prevId: string | null = null;
  private slideElapsedMs = 0;
  private prevAgeMs = 0;
  private fadeElapsedMs = 0;
  private lastTickAt: number | null = null;
  private lastRestart = 0;
  private lastStep = 0;
  private lastShuffle = false;
  private shuffleSeed = 1;
  private initialized = false;

  reset() {
    this.order = [];
    this.currentId = '';
    this.prevId = null;
    this.slideElapsedMs = 0;
    this.prevAgeMs = 0;
    this.fadeElapsedMs = 0;
    this.lastTickAt = null;
    this.initialized = false;
  }

  private ensureOrder(slides: SlideshowSlide[], shuffle: boolean, keepCurrent?: string) {
    const ids = slides.map(s => s.id);
    if (!ids.length) {
      this.order = [];
      return;
    }
    if (!shuffle) {
      this.order = ids;
      return;
    }
    const existingSet = new Set(ids);
    const preserved = this.order.filter(id => existingSet.has(id));
    const added = ids.filter(id => !preserved.includes(id));
    if (!preserved.length || this.lastShuffle !== shuffle) {
      this.order = deterministicShuffle(ids, ++this.shuffleSeed, keepCurrent);
    } else if (added.length) {
      this.order = [...preserved, ...deterministicShuffle(added, ++this.shuffleSeed)];
    } else {
      this.order = preserved;
    }
  }

  private transitionTo(nextId: string, now: number) {
    if (!nextId || nextId === this.currentId) return;
    this.prevId = this.currentId || null;
    this.prevAgeMs = this.slideElapsedMs;
    this.currentId = nextId;
    this.slideElapsedMs = 0;
    this.fadeElapsedMs = 0;
    this.lastTickAt = now;
  }

  sync(source: StudioSource, now = performance.now()) {
    const config = source.slideshow;
    const slides = config?.slides ?? [];
    if (!config || !slides.length) {
      this.reset();
      return;
    }
    const fadeMs = effectiveTransitionMs(config);
    const restart = source.playback?.restart ?? 0;
    const step = source.playback?.step ?? 0;

    if (!this.initialized) {
      this.initialized = true;
      this.lastShuffle = config.shuffle;
      this.ensureOrder(slides, config.shuffle);
      this.currentId = this.order[0];
      this.prevId = null;
      this.slideElapsedMs = 0;
      this.prevAgeMs = 0;
      this.fadeElapsedMs = fadeMs;
      this.lastTickAt = now;
      this.lastRestart = restart;
      this.lastStep = step;
      return;
    }

    // Update slide list & shuffle cleanly while keeping current slide active.
    this.ensureOrder(slides, config.shuffle, this.currentId);
    this.lastShuffle = config.shuffle;

    if (!this.order.includes(this.currentId)) {
      this.currentId = this.order[0];
      this.prevId = null;
      this.slideElapsedMs = 0;
      this.fadeElapsedMs = fadeMs;
    }
    if (this.prevId && !this.order.includes(this.prevId)) {
      this.prevId = null;
      this.fadeElapsedMs = fadeMs;
    }

    if (restart !== this.lastRestart) {
      this.lastRestart = restart;
      const firstId = this.order[0];
      if (firstId && firstId !== this.currentId) {
        this.transitionTo(firstId, now);
      } else {
        this.slideElapsedMs = 0;
        this.prevId = null;
        this.fadeElapsedMs = fadeMs;
      }
    }

    if (step !== this.lastStep) {
      this.lastStep = step;
      const targetId = source.playback?.targetSlideId;
      if (targetId && this.order.includes(targetId)) {
        this.transitionTo(targetId, now);
      } else if (this.order.length > 1) {
        const dir = source.playback?.stepDirection === -1 ? -1 : 1;
        const pos = Math.max(0, this.order.indexOf(this.currentId));
        const nextPos = (pos + dir + this.order.length) % this.order.length;
        this.transitionTo(this.order[nextPos], now);
      }
    }
  }

  sample(source: StudioSource, now = performance.now()): SlideshowFrameState | null {
    this.sync(source, now);
    const config = source.slideshow;
    const slides = config?.slides ?? [];
    if (!config || !slides.length) return null;

    const fadeMs = effectiveTransitionMs(config);
    const dt = this.lastTickAt === null ? 0 : Math.max(0, Math.min(250, now - this.lastTickAt));
    this.lastTickAt = now;

    const paused = !!source.playback?.paused;

    if (this.prevId !== null) {
      // Finish an in-flight crossfade smoothly even if paused (e.g. manual Next while paused).
      this.fadeElapsedMs += dt;
      if (!paused) this.prevAgeMs += dt;
      if (this.fadeElapsedMs >= fadeMs) {
        this.fadeElapsedMs = fadeMs;
        this.prevId = null;
      }
    }

    if (!paused) {
      this.slideElapsedMs += dt;
      if (slides.length > 1 && this.slideElapsedMs >= config.durationMs) {
        const pos = Math.max(0, this.order.indexOf(this.currentId));
        const atEnd = pos >= this.order.length - 1;
        if (atEnd && !source.loop) {
          this.slideElapsedMs = config.durationMs;
        } else {
          let nextId: string;
          if (atEnd && config.shuffle) {
            const reshuffled = deterministicShuffle(slides.map(s => s.id), ++this.shuffleSeed);
            if (reshuffled.length > 1 && reshuffled[0] === this.currentId) {
              [reshuffled[0], reshuffled[1]] = [reshuffled[1], reshuffled[0]];
            }
            this.order = reshuffled;
            nextId = this.order[0];
          } else {
            nextId = this.order[(pos + 1) % this.order.length];
          }
          this.transitionTo(nextId, now);
        }
      } else if (slides.length === 1) {
        // Gentle continuous breathing cycle when a single slide is present.
        const cycle = config.durationMs * 2;
        if (cycle > 0) this.slideElapsedMs = this.slideElapsedMs % cycle;
      }
    }

    const byId = new Map(slides.map((s, idx) => [s.id, { slide: s, idx }]));
    const currentEntry = byId.get(this.currentId) ?? { slide: slides[0], idx: 0 };
    const prevEntry = this.prevId ? byId.get(this.prevId) ?? null : null;

    const orderPos = Math.max(0, this.order.indexOf(currentEntry.slide.id));
    const preloadUrls: string[] = [currentEntry.slide.url];
    if (prevEntry) preloadUrls.push(prevEntry.slide.url);
    for (let offset = 1; offset <= 2 && offset < this.order.length; offset++) {
      const nextEntry = byId.get(this.order[(orderPos + offset) % this.order.length]);
      if (nextEntry && !preloadUrls.includes(nextEntry.slide.url)) preloadUrls.push(nextEntry.slide.url);
    }

    const fadeProgress = prevEntry ? Math.max(0, Math.min(1, this.fadeElapsedMs / fadeMs)) : 1;
    const slideProgress = slides.length > 1
      ? Math.max(0, Math.min(1, this.slideElapsedMs / config.durationMs))
      : Math.max(0, Math.min(1, this.slideElapsedMs / (config.durationMs * 2)));

    return {
      current: currentEntry.slide,
      currentIndex: currentEntry.idx,
      currentAgeMs: this.slideElapsedMs,
      previous: prevEntry?.slide ?? null,
      previousIndex: prevEntry?.idx ?? -1,
      previousAgeMs: this.prevAgeMs,
      fadeProgress,
      slideProgress,
      isCrossfading: prevEntry !== null,
      preloadUrls,
    };
  }

  needsContinuousRender(source: StudioSource): boolean {
    const config = source.slideshow;
    if (!config?.slides.length) return false;
    if (this.prevId !== null) return true;
    if (source.playback?.paused) return false;
    return config.slides.length > 1 || config.motion !== 'none';
  }
}

// One-time pre-blurred low-res backdrop cache per decoded HTMLImageElement so
// blurred square/portrait flyer backdrops render at <0.1ms/frame on 1080p canvases.
const blurredBackdrops = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

function getBlurredBackdrop(image: HTMLImageElement): HTMLCanvasElement | null {
  if (!image.complete || !image.naturalWidth || !image.naturalHeight) return null;
  const cached = blurredBackdrops.get(image);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 216;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight) * 1.18;
  const dw = image.naturalWidth * scale;
  const dh = image.naturalHeight * scale;
  try {
    g.filter = 'blur(20px) brightness(0.52) saturate(1.22)';
  } catch { /* mock contexts without filter support */ }
  g.drawImage(image, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  try {
    g.filter = 'none';
  } catch { /* ignore */ }
  // Ensure dimmed ambiance even when ctx.filter is unsupported
  g.fillStyle = 'rgba(7, 9, 14, 0.28)';
  g.fillRect(0, 0, canvas.width, canvas.height);
  blurredBackdrops.set(image, canvas);
  return canvas;
}

function traceRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }
}

function slideMotionProgress(ageMs: number, config: SlideshowConfig, singleSlide: boolean): number {
  if (singleSlide) {
    // Smooth breathing wave 0 -> 1 -> 0 so a single welcome photo never snaps.
    const half = Math.max(3000, config.durationMs);
    const phase = (ageMs % (half * 2)) / half;
    const tri = phase <= 1 ? phase : 2 - phase;
    return easeInOutSine(tri);
  }
  const life = config.durationMs + effectiveTransitionMs(config);
  return Math.max(0, Math.min(1, ageMs / Math.max(1000, life)));
}

function drawSingleSlideImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | undefined,
  config: SlideshowConfig,
  ageMs: number,
  slideIndex: number,
  alpha: number,
  w: number,
  h: number,
  singleSlide: boolean,
  mediaFrame?: LayerMediaFrame | null,
) {
  if (alpha <= 0.002) return;
  if (!image || !image.complete || !image.naturalWidth || !image.naturalHeight) return;

  const progress = slideMotionProgress(ageMs, config, singleSlide);
  const tf = computeSlideTransform(config.motion, config.intensity, progress, slideIndex);
  const frameZoom = Math.max(1, Math.min(3, mediaFrame?.zoom ?? 1));
  const fx = Math.max(0, Math.min(1, mediaFrame?.x ?? 0.5));
  const fy = Math.max(0, Math.min(1, mediaFrame?.y ?? 0.5));

  ctx.save();
  ctx.globalAlpha *= alpha;

  if (shouldUseBlurBackdrop(config.fitMode, image.naturalWidth, image.naturalHeight, w, h)) {
    const blurred = getBlurredBackdrop(image);
    if (blurred) {
      const bgScale = 1.04 + 0.045 * progress;
      const bw = w * bgScale;
      const bh = h * bgScale;
      const bx = (w - bw) / 2 - tf.offsetXFraction * w * 0.4;
      const by = (h - bh) / 2 - tf.offsetYFraction * h * 0.4;
      ctx.drawImage(blurred, bx, by, bw, bh);
    }
    const padX = w * 0.06;
    const padY = h * 0.075;
    const maxW = Math.max(1, w - padX * 2);
    const maxH = Math.max(1, h - padY * 2);
    const contain = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight);
    const totalScale = tf.scale * frameZoom;
    const dw = image.naturalWidth * contain * totalScale;
    const dh = image.naturalHeight * contain * totalScale;
    const dx = (w - dw) * fx + tf.offsetXFraction * w * 0.45;
    const dy = (h - dh) * fy + tf.offsetYFraction * h * 0.45;
    const radius = Math.max(6, Math.min(22, Math.min(w, h) * 0.022));

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
    ctx.shadowBlur = Math.max(12, Math.min(w, h) * 0.045);
    ctx.shadowOffsetY = Math.max(4, Math.min(w, h) * 0.016);
    traceRoundedRect(ctx, dx, dy, dw, dh, radius);
    ctx.fillStyle = '#090b10';
    ctx.fill();
    ctx.restore();

    ctx.save();
    traceRoundedRect(ctx, dx, dy, dw, dh, radius);
    ctx.clip();
    ctx.drawImage(image, dx, dy, dw, dh);
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.0018);
    traceRoundedRect(ctx, dx, dy, dw, dh, radius);
    ctx.stroke();
  } else {
    const cover = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    const totalScale = tf.scale * frameZoom;
    const dw = image.naturalWidth * cover * totalScale;
    const dh = image.naturalHeight * cover * totalScale;
    const dx = (w - dw) * fx + tf.offsetXFraction * dw;
    const dy = (h - dh) * fy + tf.offsetYFraction * dh;
    ctx.drawImage(image, dx, dy, dw, dh);
  }

  ctx.restore();
}

function drawSlideshowScrim(
  ctx: CanvasRenderingContext2D,
  scrim: SlideshowScrim,
  position: SlideshowCaptionPosition,
  w: number,
  h: number,
) {
  if (scrim === 'none') return;
  const strong = scrim === 'strong';
  ctx.save();

  if (position === 'top-left') {
    const top = ctx.createLinearGradient(0, 0, 0, h * 0.6);
    top.addColorStop(0, strong ? 'rgba(6, 8, 13, 0.82)' : 'rgba(6, 8, 13, 0.62)');
    top.addColorStop(0.55, strong ? 'rgba(6, 8, 13, 0.34)' : 'rgba(6, 8, 13, 0.18)');
    top.addColorStop(1, 'rgba(6, 8, 13, 0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, w, h);
  } else {
    const bot = ctx.createLinearGradient(0, h * 0.32, 0, h);
    bot.addColorStop(0, 'rgba(6, 8, 13, 0)');
    bot.addColorStop(0.58, strong ? 'rgba(6, 8, 13, 0.52)' : 'rgba(6, 8, 13, 0.32)');
    bot.addColorStop(1, strong ? 'rgba(6, 8, 13, 0.88)' : 'rgba(6, 8, 13, 0.72)');
    ctx.fillStyle = bot;
    ctx.fillRect(0, 0, w, h);
  }

  if (position !== 'bottom-center') {
    const cx = w * 0.14;
    const cy = position === 'top-left' ? h * 0.14 : h * 0.88;
    const corner = ctx.createRadialGradient(cx, cy, 10, cx, cy, w * 0.58);
    corner.addColorStop(0, strong ? 'rgba(5, 7, 11, 0.62)' : 'rgba(5, 7, 11, 0.42)');
    corner.addColorStop(1, 'rgba(5, 7, 11, 0)');
    ctx.fillStyle = corner;
    ctx.fillRect(0, 0, w, h);
  } else if (strong) {
    const mid = ctx.createRadialGradient(w * 0.5, h * 0.5, 20, w * 0.5, h * 0.5, w * 0.58);
    mid.addColorStop(0, 'rgba(6, 8, 13, 0.34)');
    mid.addColorStop(1, 'rgba(6, 8, 13, 0.08)');
    ctx.fillStyle = mid;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.restore();
}

function wrapCaptionLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${line} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      lines.push(line);
      line = words[i];
      if (lines.length === maxLines - 1) {
        // Append remaining words on final line with ellipsis if overflowing
        const remainder = [line, ...words.slice(i + 1)].join(' ');
        let clipped = remainder;
        while (clipped.length > 3 && ctx.measureText(clipped).width > maxWidth) {
          clipped = `${clipped.slice(0, -2).trimEnd()}…`;
        }
        lines.push(clipped);
        return lines;
      }
    }
  }
  lines.push(line);
  return lines;
}

function drawSlideCaption(
  ctx: CanvasRenderingContext2D,
  slide: SlideshowSlide,
  position: SlideshowCaptionPosition,
  ageMs: number,
  fadeOutProgress: number | null,
  w: number,
  h: number,
) {
  const eyebrow = slide.eyebrow?.trim() ?? '';
  const title = slide.title?.trim() ?? '';
  const subtitle = slide.subtitle?.trim() ?? '';
  if (!eyebrow && !title && !subtitle) return;

  const enter = easeOutCubic((ageMs - 240) / 760);
  const exit = fadeOutProgress === null ? 1 : 1 - easeOutCubic(fadeOutProgress * 1.45);
  const alpha = enter * exit;
  if (alpha <= 0.01) return;

  const scale = Math.max(0.28, Math.min(w / 1920, h / 1080));
  const rise = (1 - enter) * 24 * scale;
  const padX = Math.max(18, w * 0.052);
  const padY = Math.max(18, h * 0.078);
  const centered = position === 'bottom-center';
  const maxWidth = centered ? w * 0.78 : w * 0.56;

  const eyebrowSize = Math.round(24 * scale);
  const titleSize = Math.round(60 * scale);
  const subSize = Math.round(30 * scale);
  const titleLineH = Math.round(titleSize * 1.15);
  const subLineH = Math.round(subSize * 1.32);

  const fontStack = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = centered ? 'center' : 'left';

  ctx.font = `700 ${titleSize}px ${fontStack}`;
  const titleLines = title ? wrapCaptionLines(ctx, title, maxWidth, 2) : [];
  ctx.font = `400 ${subSize}px ${fontStack}`;
  const subLines = subtitle ? wrapCaptionLines(ctx, subtitle, maxWidth, 2) : [];

  const eyebrowBlockH = eyebrow ? eyebrowSize + 18 * scale : 0;
  const titleBlockH = titleLines.length ? titleLines.length * titleLineH + (subLines.length ? 12 * scale : 0) : 0;
  const subBlockH = subLines.length ? subLines.length * subLineH : 0;
  const totalH = eyebrowBlockH + titleBlockH + subBlockH;

  const anchorX = centered ? w / 2 : padX;
  let cursorY = position === 'top-left'
    ? padY + rise
    : h - padY - totalH + rise;

  ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
  ctx.shadowBlur = 22 * scale;
  ctx.shadowOffsetY = 2 * scale;

  if (eyebrow) {
    const label = eyebrow.toUpperCase();
    ctx.font = `700 ${eyebrowSize}px ${fontStack}`;
    const baseline = cursorY + eyebrowSize;
    if (!centered) {
      const barW = Math.max(14, 30 * scale);
      const barH = Math.max(2, 4 * scale);
      ctx.fillStyle = '#ddfb73';
      ctx.fillRect(anchorX, baseline - eyebrowSize * 0.36, barW, barH);
      ctx.fillStyle = 'rgba(244, 246, 248, 0.92)';
      ctx.fillText(label, anchorX + barW + 14 * scale, baseline);
    } else {
      ctx.fillStyle = '#ddfb73';
      ctx.fillText(label, anchorX, baseline);
    }
    cursorY += eyebrowBlockH;
  }

  if (titleLines.length) {
    ctx.font = `700 ${titleSize}px ${fontStack}`;
    ctx.fillStyle = '#ffffff';
    for (const line of titleLines) {
      cursorY += titleSize;
      ctx.fillText(line, anchorX, cursorY);
      cursorY += titleLineH - titleSize;
    }
    if (subLines.length) cursorY += 12 * scale;
  }

  if (subLines.length) {
    ctx.font = `400 ${subSize}px ${fontStack}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    for (const line of subLines) {
      cursorY += subSize;
      ctx.fillText(line, anchorX, cursorY);
      cursorY += subLineH - subSize;
    }
  }

  ctx.restore();
}

function drawProgressBar(ctx: CanvasRenderingContext2D, progress: number, w: number, h: number) {
  const barH = Math.max(2, Math.round(h * 0.0045));
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(0, h - barH, w, barH);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.fillRect(0, h - barH, w * Math.max(0, Math.min(1, progress)), barH);
  ctx.restore();
}

/**
 * Unified Canvas 2D slideshow renderer used across live Program/Outputs,
 * Multiview, Studio design canvas, and Source Dialog live preview.
 */
export function paintSlideshow(
  ctx: CanvasRenderingContext2D,
  source: StudioSource,
  frame: SlideshowFrameState | null,
  getImage: (url: string) => HTMLImageElement | undefined,
  w: number,
  h: number,
  mediaFrame?: LayerMediaFrame | null,
) {
  const config = source.slideshow;
  if (!config || !frame) return;

  ctx.save();
  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, w, h);

  const singleSlide = config.slides.length <= 1;
  const crossAlpha = easeInOutSine(frame.fadeProgress);

  if (frame.previous) {
    drawSingleSlideImage(
      ctx,
      getImage(mediaAssetUrl(frame.previous.url)),
      config,
      frame.previousAgeMs,
      frame.previousIndex,
      1,
      w,
      h,
      false,
      mediaFrame,
    );
  }

  drawSingleSlideImage(
    ctx,
    getImage(mediaAssetUrl(frame.current.url)),
    config,
    frame.currentAgeMs,
    frame.currentIndex,
    frame.previous ? crossAlpha : 1,
    w,
    h,
    singleSlide,
    mediaFrame,
  );

  drawSlideshowScrim(ctx, config.scrim, config.captionPosition, w, h);

  if (config.showCaptions) {
    if (frame.previous) {
      drawSlideCaption(ctx, frame.previous, config.captionPosition, frame.previousAgeMs, frame.fadeProgress, w, h);
    }
    drawSlideCaption(ctx, frame.current, config.captionPosition, frame.currentAgeMs, null, w, h);
  }

  if (config.showProgress && config.slides.length > 1) {
    drawProgressBar(ctx, frame.slideProgress, w, h);
  }

  ctx.restore();
}
