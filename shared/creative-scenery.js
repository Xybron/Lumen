// Scenery for the creative styles: geometric blocks, seventies stripes, paper
// hills, leaded glass, leaves and a newspaper photograph. Each function returns
// SVG markup for a given size, so one drawing serves a Social card and a study
// page. Everything is drawn from a seed and looks the same on every computer.
import { mix, rng, smooth } from './social-art.js';

const n1 = n => Number(n.toFixed(1));
const at = (cx, cy, r, turn) => [n1(cx + Math.cos(turn) * r), n1(cy + Math.sin(turn) * r)];
/** Wraps SVG markup so it fills a card behind the text. */
export const scene = (width, height, body, style = '') => `<svg class="art-fill" style="${style}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;

// ---- Blocks: a wall of flat shapes ------------------------------------------
const MOTIFS = [
  (a, b) => `<path d="M0 0H100A100 100 0 0 1 0 100Z" fill="${a}"/>`,
  (a, b) => `<path d="M0 50A50 50 0 0 1 100 50ZM0 100A50 50 0 0 1 100 100Z" fill="${a}"/>`,
  (a, b) => `<circle cx="50" cy="50" r="36" fill="${a}"/>`,
  (a, b, bg) => `<path d="M0 0H100A100 100 0 0 1 0 100Z" fill="${a}"/><path d="M0 0H68A68 68 0 0 1 0 68Z" fill="${bg}"/><path d="M0 0H36A36 36 0 0 1 0 36Z" fill="${b}"/>`,
  (a, b) => `<path d="M0 0H100V100Z" fill="${a}"/>`,
  (a, b) => `<path d="M0 0A100 100 0 0 1 100 100A100 100 0 0 1 0 0Z" fill="${a}"/>`,
  (a, b) => `<path d="M0 0H20V100H0ZM40 0H60V100H40ZM80 0H100V100H80Z" fill="${a}"/>`,
  (a, b, bg) => `<circle cx="50" cy="50" r="50" fill="${a}"/><circle cx="50" cy="50" r="22" fill="${b}"/>`,
  (a, b) => `<path d="M0 0H50V50H0ZM50 50H100V100H50Z" fill="${a}"/><circle cx="75" cy="25" r="16" fill="${b}"/><circle cx="25" cy="75" r="16" fill="${b}"/>`,
  (a, b) => `<path d="M0 0A50 50 0 0 0 100 0Z" fill="${a}"/><path d="M0 100A50 50 0 0 1 100 100Z" fill="${b}"/>`,
];
/** A wall of tiles from (x, y). `skip` names cells, as "column,row", left empty for a number. */
export function blockWall(x, y, columns, rows, size, colors, seed, skip = []) {
  const r = rng(seed), pick = without => { const left = colors.filter(color => !without.includes(color)); return left[Math.floor(r() * left.length)]; };
  const above = []; let out = '', last = -1;
  for (let row = 0; row < rows; row++) for (let column = 0, before = ''; column < columns; column++) {
    const bg = pick([before, above[column]]), a = pick([bg]), b = pick([bg, a]), turn = Math.floor(r() * 4) * 90;
    let kind = Math.floor(r() * MOTIFS.length); if (kind === last) kind = (kind + 3) % MOTIFS.length;
    before = above[column] = bg; last = kind;
    if (skip.includes(`${column},${row}`)) continue;
    // A hair of overlap keeps the seams between tiles from showing.
    out += `<g transform="translate(${n1(x + column * size)} ${n1(y + row * size)}) scale(${size / 100})"><rect width="100.6" height="100.6" fill="${bg}"/><g transform="rotate(${turn} 50 50)">${MOTIFS[kind](a, b, bg)}</g></g>`;
  }
  return out;
}

// ---- Groove: stripes, arches and rays ----------------------------------------
/** Concentric bands around a point: a rainbow arch, a corner or a full disc. */
export const bands = (cx, cy, outer, width, colors, core) => colors.map((color, i) => `<circle cx="${cx}" cy="${cy}" r="${n1(outer - i * width)}" fill="${color}"/>`).join('') + (core ? `<circle cx="${cx}" cy="${cy}" r="${n1(outer - colors.length * width)}" fill="${core}"/>` : '');
/** Straight rays fanning out from a point, past every edge. */
export function rays(cx, cy, reach, count, color, opacity = 1) {
  let d = '';
  for (let i = 0; i < count; i++) { const from = i / count * Math.PI * 2, [ax, ay] = at(cx, cy, reach, from), [bx, by] = at(cx, cy, reach, from + Math.PI / count); d += `M${cx} ${cy}L${ax} ${ay}L${bx} ${by}Z`; }
  return `<path d="${d}" fill="${color}" opacity="${opacity}"/>`;
}
/** A ribbon of stripes that rolls across the card as one long wave. */
export function ribbon(width, y, swing, stripe, colors) {
  return colors.map((color, i) => { const top = y + i * stripe; return `<path d="M-40 ${n1(top)}C${n1(width * .22)} ${n1(top - swing)} ${n1(width * .34)} ${n1(top - swing)} ${n1(width * .5)} ${n1(top)}S${n1(width * .8)} ${n1(top + swing)} ${width + 40} ${n1(top)}" fill="none" stroke="${color}" stroke-width="${stripe + 1}"/>`; }).join('');
}

// ---- Paper Cut: hills cut from card -------------------------------------------
const cutShadow = (id, amount = .34) => `<filter id="${id}" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="-7" stdDeviation="9" flood-color="#000" flood-opacity="${amount}"/></filter>`;
/** Layers of cut paper from back to front. `top` is where the farthest layer starts, as a share of the height. */
export function hills(id, width, height, top, colors, seed, { waves = false, shadow = .3 } = {}) {
  const r = rng(seed); let out = `<defs>${cutShadow(`${id}h`, shadow)}</defs>`;
  colors.forEach((color, i) => {
    const base = height * (top + (1 - top) * (i / colors.length) * .92), points = [], steps = waves ? 9 : 4 + (i % 2), swing = height * (waves ? .016 : .05) * (1 - i * .09);
    for (let k = -1; k <= steps + 1; k++) points.push([k / steps * width + (waves ? (i % 2) * width / steps / 2 : (r() - .5) * width * .09), base + (waves ? (k % 2 ? -swing : swing) : (r() - .5) * 2 * swing + Math.sin(k * 1.9 + i * 2.2) * swing * .6)]);
    out += `<path d="${smooth(points)} L${width + 200} ${height + 80} L-200 ${height + 80} Z" fill="${color}" filter="url(#${id}h)"/>`;
  });
  return out;
}
/** A sun or moon of stacked paper discs. */
export const paperSun = (id, cx, cy, radius, colors) => `<defs><filter id="${id}s" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity=".2"/></filter></defs>${colors.map((color, i) => `<circle cx="${cx}" cy="${cy}" r="${n1(radius * (1 - i * .2))}" fill="${color}" filter="url(#${id}s)"/>`).join('')}`;
export const paperCloud = (id, x, y, size, color) => `<g transform="translate(${x} ${y}) scale(${size / 200})" filter="url(#${id}s)"><path d="M30 96A28 28 0 0 1 34 42A40 40 0 0 1 108 26A34 34 0 0 1 166 50A24 24 0 0 1 170 96Z" fill="${color}"/></g>`;
/** Four-pointed stars. `clear` names an area to leave empty: its left, top and right as shares of the space. */
export function stars(width, height, count, color, seed, clear) {
  const r = rng(seed); let d = '';
  for (let i = 0; i < count; i++) { const x = r() * width, y = r() * height, s = 3 + r() * r() * 9; if (clear && y > clear[1] * height && x > clear[0] * width && x < clear[2] * width) continue; d += `M${n1(x)} ${n1(y - s)}L${n1(x + s * .3)} ${n1(y - s * .3)}L${n1(x + s)} ${n1(y)}L${n1(x + s * .3)} ${n1(y + s * .3)}L${n1(x)} ${n1(y + s)}L${n1(x - s * .3)} ${n1(y + s * .3)}L${n1(x - s)} ${n1(y)}L${n1(x - s * .3)} ${n1(y - s * .3)}Z`; }
  return `<path d="${d}" fill="${color}"/>`;
}

// ---- Stained Glass: jewel pieces between lead lines -----------------------------
const sector = (cx, cy, inner, outer, from, to) => {
  const [ax, ay] = at(cx, cy, outer, from), [bx, by] = at(cx, cy, outer, to), [ex, ey] = at(cx, cy, inner, to), [fx, fy] = at(cx, cy, inner, from), wide = to - from > Math.PI ? 1 : 0;
  return `M${ax} ${ay}A${n1(outer)} ${n1(outer)} 0 ${wide} 1 ${bx} ${by}L${ex} ${ey}A${n1(inner)} ${n1(inner)} 0 ${wide} 0 ${fx} ${fy}Z`;
};
/** Glass filling the card in broken rings around a point, like light bursting out of it. */
export function glassField(width, height, cx, cy, colors, lead, seed, { inner = 120, step = 150, line = 8 } = {}) {
  const r = rng(seed), reach = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy)); let out = '', radius = inner, before = '';
  for (let ring = 0; radius < reach; ring++) {
    const depth = step * (.75 + r() * .6), pieces = Math.max(10, Math.round(2 * Math.PI * radius / (step * 1.25))), offset = r() * 6.28;
    let turn = offset;
    for (let i = 0; i < pieces; i++) {
      const next = i === pieces - 1 ? offset + Math.PI * 2 : turn + Math.PI * 2 / pieces * (.7 + r() * .6), color = colors.filter(c => c !== before)[Math.floor(r() * (colors.length - 1))]; before = color;
      const tone = r() < .5 ? mix(color, '#ffffff', r() * .22) : mix(color, '#000000', r() * .34);
      out += `<path d="${sector(cx, cy, radius, radius + depth, turn, Math.min(next, offset + Math.PI * 2))}" fill="${tone}"/>`;
      turn = next; if (turn >= offset + Math.PI * 2) break;
    }
    radius += depth;
  }
  return `<g stroke="${lead}" stroke-width="${line}" stroke-linejoin="round">${out}</g>`;
}
/** A round window of petals. The middle stays clear for a number or a mark. */
export function roseWindow(cx, cy, radius, colors, lead, { petals = 12, line = 7, core = '#0b0a12' } = {}) {
  let out = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${lead}"/>`;
  const color = i => colors[i % colors.length];
  for (let i = 0; i < petals * 2; i++) out += `<path d="${sector(cx, cy, radius * .84, radius * .97, i / petals * Math.PI, (i + 1) / petals * Math.PI)}" fill="${i % 2 ? mix(color(i >> 1), '#ffffff', .12) : mix(color((i >> 1) + 2), '#000000', .12)}"/>`;
  for (let i = 0; i < petals; i++) { const turn = (i + .5) / petals * Math.PI * 2; out += `<path d="${sector(cx, cy, radius * .4, radius * .84, i / petals * Math.PI * 2, (i + 1) / petals * Math.PI * 2)}" fill="${mix(color(i + 1), '#000000', .3)}"/>`; const [px, py] = at(cx, cy, radius * .665, turn); out += `<circle cx="${px}" cy="${py}" r="${n1(radius * .145)}" fill="${mix(color(i), '#ffffff', .16)}"/>`; }
  return `<g stroke="${lead}" stroke-width="${line}" stroke-linejoin="round">${out}<circle cx="${cx}" cy="${cy}" r="${n1(radius * .4)}" fill="${core}"/></g>`;
}
/** A pointed window from `spring` (where the curve starts) up to `peak`. */
export const lancet = (left, right, peak, spring, bottom) => { const mid = (left + right) / 2, rise = spring - peak; return `M${left} ${bottom}V${spring}C${left} ${n1(spring - rise * .56)} ${n1(left + (mid - left) * .5)} ${n1(peak + rise * .16)} ${mid} ${peak}C${n1(right - (right - mid) * .5)} ${n1(peak + rise * .16)} ${right} ${n1(spring - rise * .56)} ${right} ${spring}V${bottom}Z`; };

// ---- Botanical: soft leaves ----------------------------------------------------
const LEAF = { round: 'M0 0C12 -26 54 -34 78 0C54 34 12 26 0 0Z', long: 'M0 0C22 -20 70 -22 112 0C70 22 22 20 0 0Z', fern: 'M0 0C18 -11 60 -13 92 0C60 13 18 11 0 0Z' };
/** A curved branch growing from (x, y). Angles are in degrees; 0 points right. */
export function branch(x, y, angle, length, { leaf = 'round', color, stem = color, count = 9, size = 1, bend = 24, opacity = .9, vein = '' } = {}) {
  const at2 = t => { const a = (angle + bend * t) * Math.PI / 180, mid = (angle + bend * t / 2) * Math.PI / 180; return [x + Math.cos(mid) * length * t, y + Math.sin(mid) * length * t, a]; };
  let leaves = ''; const path = [];
  for (let i = 0; i <= 10; i++) { const [px, py] = at2(i / 10); path.push([px, py]); }
  for (let i = 1; i <= count; i++) {
    const t = .1 + .86 * i / count, [px, py, a] = at2(t), scale = size * (1.12 - t * .62) * (leaf === 'fern' ? .86 : 1);
    for (const side of [-1, 1]) leaves += `<g transform="translate(${n1(px)} ${n1(py)}) rotate(${n1(a * 180 / Math.PI + side * (leaf === 'fern' ? 58 : 48))}) scale(${n1(scale * 100) / 100})"><path d="${LEAF[leaf]}"/>${vein ? `<path d="M4 0H${leaf === 'long' ? 96 : 66}" stroke="${vein}" stroke-width="2" fill="none"/>` : ''}</g>`;
  }
  const [tx, ty, ta] = at2(1); leaves += `<g transform="translate(${n1(tx)} ${n1(ty)}) rotate(${n1(ta * 180 / Math.PI)}) scale(${n1(size * 55) / 100})"><path d="${LEAF[leaf]}"/></g>`;
  return `<g opacity="${opacity}"><path d="${smooth(path)}" fill="none" stroke="${stem}" stroke-width="${n1(5 * size)}" stroke-linecap="round"/><g fill="${color}">${leaves}</g></g>`;
}

// ---- Front Page: a photograph in newspaper dots -----------------------------------
/** A sunrise over hills printed in halftone dots. */
export function sunrisePhoto(width, height, ink, pitch = 13) {
  const cx = width * .5, horizon = height * .66, sun = Math.min(width, height) * .24; let d = '';
  for (let row = 0, y = pitch / 2; y < height; row++, y += pitch * .86) for (let x = row % 2 ? pitch : pitch / 2; x < width; x += pitch) {
    const hill = horizon + Math.sin(x / width * 5.2 + .4) * height * .05, near = height * .82 + Math.sin(x / width * 4 + 2.6) * height * .06, from = Math.hypot(x - cx, y - horizon);
    const turn = Math.atan2(y - horizon, x - cx), ray = Math.sin(turn * 26) > 0 ? .1 : 0;
    const dark = y > near ? .92 : y > hill ? .62 + (y - hill) / height * .4 : from < sun ? .02 : Math.min(.56, .1 + ray + (from - sun) / width * .62);
    const radius = Math.sqrt(dark) * pitch * .6; if (radius > .8) d += `M${n1(x - radius)} ${n1(y)}a${n1(radius)} ${n1(radius)} 0 1 0 ${n1(radius * 2)} 0a${n1(radius)} ${n1(radius)} 0 1 0 ${n1(-radius * 2)} 0`;
  }
  return `<path d="${d}" fill="${ink}"/>`;
}
