// Decorative artwork for the creative styles: inline SVG and CSS only, so a
// rendered card never fetches anything. Shared by the Social set and the study
// set, in the preview and the export. IDs take a prefix because a preview hides
// every card but one, and a hidden SVG cannot lend its gradients to another.

export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = n => n.toFixed(1);

const channels = hex => { const h = hex.slice(1), full = h.length === 3 ? [...h].map(c => c + c).join('') : h; return [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16)); };
/** A hex colour with transparency. */
export const alpha = (hex, amount) => `rgba(${channels(hex).join(',')},${String(amount).replace(/^0(?=\.)/, '')})`;
/** A hex colour moved toward another: mix('#ff0000', '#000000', .5) is half as bright. */
export const mix = (hex, other, amount) => { const a = channels(hex), b = channels(other); return `#${a.map((value, at) => Math.round(value + (b[at] - value) * amount).toString(16).padStart(2, '0')).join('')}`; };
/** A CSS background made of a design's picture (already a data URI) under a shade that keeps text readable. */
export const pictureLayer = (d, shade, base) => `${shade},url(${d.picture}) var(--pan,50%) 50%/cover no-repeat,${base}`;

/** Deterministic random numbers, so a card looks the same in the preview and the export. */
export function rng(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/** Catmull-Rom points to a smooth cubic path. */
export function smooth(points, closed = false) {
  const P = closed ? [points[points.length - 1], ...points, points[0], points[1]] : [points[0], ...points, points[points.length - 1]];
  let d = `M${f1(P[1][0])} ${f1(P[1][1])}`;
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    d += ` C${f1(p1[0] + (p2[0] - p0[0]) / 6)} ${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)} ${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d + (closed ? 'Z' : '');
}
/** A hand-drawn loop that overshoots its start, like a marker circle. */
export function roughEllipse(cx, cy, rx, ry, seed, turns = 1.8) {
  const r = rng(seed), start = r() * 6.28, a = r() * 6.28, b = r() * 6.28, steps = 36, points = [];
  for (let i = 0; i <= steps * turns; i++) {
    const t = start + i / steps * 6.283, k = i / (steps * turns);
    const w = 1 + .045 * Math.sin(2 * t + a) + .025 * Math.sin(5 * t + b) + k * .07;
    points.push([cx + Math.cos(t) * rx * w, cy + Math.sin(t) * ry * w]);
  }
  return smooth(points);
}
export function roughBox(size, seed) {
  const r = rng(seed), j = () => (r() - .5) * size * .09;
  return `M${f1(3 + j())} ${f1(4 + j())} L${f1(size - 3 + j())} ${f1(2 + j())} L${f1(size - 2 + j())} ${f1(size - 3 + j())} L${f1(2 + j())} ${f1(size - 2 + j())} Z`;
}
/** A field of thick rounded worm strokes. */
export function squigglePaths(width, height, seed, count = 40) {
  const r = rng(seed); let d = '';
  for (let i = 0; i < count; i++) {
    let x = r() * (width + 200) - 100, y = r() * (height + 200) - 100, a = r() * 6.28; const points = [[x, y]];
    for (let s = 0, n = 2 + Math.floor(r() * 3); s < n; s++) { a += (r() - .5) * 2.6; const len = 80 + r() * 120; x += Math.cos(a) * len; y += Math.sin(a) * len; points.push([x, y]); }
    d += `<path d="${smooth(points)}"/>`;
  }
  return d;
}
export function squiggles(width, height, seed, { color = '#c5a6f2', stroke = 64, opacity = .62, count = Math.round(40 * height / 1350) } = {}) {
  return `<svg class="art-fill" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}">${squigglePaths(width, height, seed, count)}</g></svg>`;
}
/** Speckled cork for a real pinboard: dark and light crumbs over the board's colour. */
export function corkCrumbs(width, height, seed) {
  const r = rng(seed), count = Math.round(width * height / 5200); let dark = '', light = '';
  for (let i = 0; i < count; i++) {
    const x = r() * width, y = r() * height, size = 1.5 + r() * r() * 9, turn = r() * 3.14, dx = Math.cos(turn) * size, dy = Math.sin(turn) * size;
    const crumb = `M${f1(x - dx)} ${f1(y - dy)}L${f1(x + dx)} ${f1(y + dy)}`;
    if (r() < .62) dark += crumb; else light += crumb;
  }
  return `<g fill="none" stroke-linecap="round" stroke-width="5"><path d="${dark}" stroke="#6d3f17" opacity=".42"/><path d="${light}" stroke="#fbe0b4" opacity=".5"/></g>`;
}
export const cork = (d, seed) => `<svg class="art-fill" viewBox="0 0 ${d.width} ${d.height}" preserveAspectRatio="none" aria-hidden="true">${corkCrumbs(d.width, d.height, seed)}</svg>${grain(.5, 'multiply', .7)}`;
/** An SVG drawing as a CSS background image. */
export const svgImage = (width, height, body) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`)}")`;
/** The same worm field as a CSS background image, for paginated study pages. */
export function squiggleImage(width, height, seed, options = {}) {
  const { color = '#c5a6f2', stroke = 64, opacity = .62, count = 40 } = options;
  return svgImage(width, height, `<g fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}">${squigglePaths(width, height, seed, count)}</g>`);
}
/** Paper grain as a tiling CSS image. */
export const noise = (alpha = .55, frequency = .85) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 ${alpha} 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`)}")`;
export const grain = (opacity, blend = 'overlay', frequency) => `<div class="art-grain" style="background-image:${noise(.6, frequency)};opacity:${opacity};mix-blend-mode:${blend}"></div>`;

export const ICONS = {
  heart: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20.3 4.4 13a4.9 4.9 0 0 1 0-7 5 5 0 0 1 7 0l.6.6.6-.6a5 5 0 0 1 7 0 4.9 4.9 0 0 1 0 7Z"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.5C10.5 5 8 4.5 4 4.5v13c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-13c-4 0-6.5.5-8 2Z"/><path d="M12 6.5v13"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
};
export const spark = (size, style, color = 'currentColor') => `<svg class="art-abs" style="width:${size}px;height:${size}px;color:${color};${style}" viewBox="0 0 100 100" aria-hidden="true"><path fill="currentColor" d="M50 0C54 34 66 46 100 50 66 54 54 66 50 100 46 66 34 54 0 50 34 46 46 34 50 0Z"/></svg>`;
export function pushpin(id, style, hue = '#5868e8', deep = mix(hue, '#000000', .6), rim = mix(hue, '#000000', .35)) {
  return `<svg class="art-abs" style="width:120px;height:130px;filter:drop-shadow(8px 14px 8px rgba(0,0,0,.35));${style}" viewBox="0 0 110 120" aria-hidden="true"><defs><radialGradient id="${id}" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#e3e7ff"/><stop offset=".4" stop-color="${hue}"/><stop offset="1" stop-color="${deep}"/></radialGradient></defs><path d="M55 72 60 116" stroke="#8d939b" stroke-width="5" stroke-linecap="round"/><ellipse cx="55" cy="70" rx="27" ry="10" fill="${rim}"/><path d="M36 68C36 44 74 44 74 68Z" fill="url(#${id})"/><circle cx="55" cy="36" r="29" fill="url(#${id})"/><ellipse cx="45" cy="25" rx="10" ry="6.5" fill="rgba(255,255,255,.75)"/></svg>`;
}
export function pen(id, style) {
  return `<svg class="art-abs" style="width:86px;height:620px;filter:drop-shadow(16px 22px 14px rgba(20,0,40,.45));${style}" viewBox="0 0 90 640" aria-hidden="true"><defs><linearGradient id="${id}b" x1="0" x2="1"><stop offset="0" stop-color="#262626"/><stop offset=".42" stop-color="#555"/><stop offset=".56" stop-color="#121212"/><stop offset="1" stop-color="#030303"/></linearGradient><linearGradient id="${id}m" x1="0" x2="1"><stop offset="0" stop-color="#85888d"/><stop offset=".42" stop-color="#f6f7f9"/><stop offset=".62" stop-color="#b3b6bb"/><stop offset="1" stop-color="#63666b"/></linearGradient><pattern id="${id}k" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M0 7 7 0" stroke="rgba(0,0,0,.35)" stroke-width="1.4"/></pattern></defs><path d="M31 598 45 640 59 598Z" fill="url(#${id}m)"/><rect x="27" y="468" width="36" height="136" rx="7" fill="url(#${id}m)"/><rect x="27" y="468" width="36" height="136" rx="7" fill="url(#${id}k)"/><rect x="25" y="46" width="40" height="432" rx="13" fill="url(#${id}b)"/><rect x="22" y="0" width="46" height="62" rx="15" fill="url(#${id}m)"/><rect x="59" y="62" width="10" height="210" rx="5" fill="url(#${id}m)"/></svg>`;
}
export const tape = (style, color, width = 230) => `<div class="art-tape" style="width:${width}px;background-color:${color};${style}"></div>`;
/** A round sticker with a torn edge, halftone dots and text running around it. */
export function sticker(id, style, label, core = '#7b2cd6') {
  const r = rng(5), points = [];
  for (let i = 0; i < 96; i++) { const t = i / 96 * 6.283, radius = 117 + (r() - .5) * 7; points.push(`${f1(120 + Math.cos(t) * radius)},${f1(120 + Math.sin(t) * radius)}`); }
  // The ring holds about 38 letters at full size; repeat short labels, shrink long ones.
  const ring = `${String(label).toUpperCase()} ✦ `, text = ring.length <= 19 ? ring.repeat(2) : ring;
  const size = Math.max(10, Math.min(17.5, 535 / (Array.from(text).length * .78)));
  return `<svg class="art-abs" style="filter:drop-shadow(10px 16px 14px rgba(30,0,60,.4));transform:rotate(-12deg);${style}" viewBox="0 0 240 240" aria-hidden="true"><defs><pattern id="${id}d" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="4.5" cy="4.5" r="2.3" fill="#2a0b52" opacity=".55"/></pattern><path id="${id}c" d="M120 120m-86 0a86 86 0 1 1 172 0a86 86 0 1 1-172 0"/></defs><polygon points="${points.join(' ')}" fill="#fff"/><circle cx="120" cy="120" r="104" fill="#151515"/><circle cx="120" cy="120" r="97" fill="#f4f1ff"/><circle cx="120" cy="120" r="97" fill="url(#${id}d)"/><text font-family="Lumen Montserrat, Lumen Montserrat Ext, Arial, sans-serif" font-weight="800" font-size="${f1(size)}" fill="#151515" textLength="535" lengthAdjust="spacing"><textPath href="#${id}c">${escapeHTML(text)}</textPath></text><circle cx="120" cy="120" r="52" fill="${core}"/><g transform="translate(92 92) scale(2.35)" fill="#fff"><path d="M12 20.3 4.4 13a4.9 4.9 0 0 1 0-7 5 5 0 0 1 7 0l.6.6.6-.6a5 5 0 0 1 7 0 4.9 4.9 0 0 1 0 7Z"/></g></svg>`;
}
/** A marker loop sized to its parent, for circling a number or a phrase. */
export const roughCircle = (width, height, color, seed, stroke = 6) => `<svg class="art-loop" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><path d="${roughEllipse(width / 2, height / 2, width / 2 - 10, height / 2 - 10, seed)}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
export const roughCheckbox = (seed, color, size = 58) => `<svg style="width:${size}px;height:${size}px;flex:none" viewBox="0 0 58 58" aria-hidden="true"><path d="${roughBox(58, seed)}" fill="none" stroke="${color}" stroke-width="4.5" stroke-linejoin="round"/></svg>`;
/** CSS shared by every creative document that uses this artwork. */
/** The torn zigzag ends of a strip of washi tape. */
export const TAPE_CLIP = 'polygon(0 0,4% 12.5%,0 25%,4% 37.5%,0 50%,4% 62.5%,0 75%,4% 87.5%,0 100%,100% 100%,96% 87.5%,100% 75%,96% 62.5%,100% 50%,96% 37.5%,100% 25%,96% 12.5%,100% 0)';
export const ART_CSS = `.art-abs{position:absolute;pointer-events:none}.art-fill{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.art-grain{position:absolute;inset:0;pointer-events:none;z-index:40}
.art-loop{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.art-tape{position:absolute;height:64px;opacity:.82;z-index:5;pointer-events:none;background-image:repeating-linear-gradient(90deg,rgba(255,255,255,.22) 0 9px,transparent 9px 18px);clip-path:${TAPE_CLIP};box-shadow:0 2px 4px rgba(0,0,0,.1)}`;

/** Runs inside a finished document: a dark logo on a dark card, or a light one on a light card, gets a plate in the colour of the words beside it. */
export function plateLogos() {
  const light = (r, g, b) => (.2126 * r + .7152 * g + .0722 * b) / 255, side = 24;
  for (const img of document.images) try {
    const canvas = document.createElement('canvas'), paint = canvas.getContext('2d');
    canvas.width = canvas.height = side; paint.drawImage(img, 0, 0, side, side);
    const dots = paint.getImageData(0, 0, side, side).data; let sum = 0, seen = 0;
    for (let i = 0; i < dots.length; i += 4) { const a = dots[i + 3] / 255; sum += a * light(dots[i], dots[i + 1], dots[i + 2]); seen += a; }
    const words = light(...getComputedStyle(img.parentElement).color.match(/[\d.]+/g).map(Number)), shade = sum / seen;
    // A logo that fills its picture brings its own background.
    if (seen < side * side * .9 && (words > .5 ? shade < .3 : shade > .8)) img.classList.add('plate');
  } catch { /* The logo stays as it is. */ }
}
export const PLATE_CSS = '.plate{background:currentColor;padding:6px 10px;border-radius:10px}';
