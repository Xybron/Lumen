// Everyone without a photo gets their own piece of stained glass: one light, and the
// rays it sends through coloured panes. The drawing depends only on the seed, so a
// person looks the same on every computer, with or without internet.
// Changing anything in this file changes everybody's picture.

// lead between the panes, the light itself, bright, second colour, deep
const PALETTES = [
  ['#14200d', '#f1ffc4', '#d3f25c', '#6fbf4e', '#1f6b45'],
  ['#260d10', '#ffe9c2', '#ff9a4d', '#f0564a', '#8f2448'],
  ['#07182f', '#dcecff', '#58a6ff', '#ffb84f', '#1c4fb3'],
  ['#160f36', '#f0e4ff', '#a98bff', '#ff8f9a', '#4e35b5'],
  ['#05211f', '#d9fff0', '#4fdcc0', '#ffd07a', '#0f7480'],
  ['#250a2a', '#ffe0f0', '#ff7dbb', '#8cc8ff', '#8a2b96'],
  ['#0a2214', '#f4ffd0', '#63d37f', '#ffdb5e', '#137558'],
  ['#0c1236', '#d6fff4', '#62e6c3', '#7a7dff', '#3335a6'],
  ['#28110a', '#ffeed6', '#ffb273', '#d9633a', '#7b3023'],
  ['#062033', '#e2f7ff', '#4fc3f2', '#ff9c86', '#156a9e'],
  ['#231a06', '#fff5c7', '#ffd04a', '#f28a3c', '#96601a'],
  ['#1d0c2b', '#fbe7ff', '#c48cff', '#ffc964', '#6d34ad'],
  ['#2a0a16', '#e6fff2', '#ff6f86', '#7fe3b8', '#9c1f4f'],
  ['#10161c', '#eef6ff', '#9fb4cc', '#d3f25c', '#43607e'],
];
const EDGE = 100;

/** Numbers from 0 to 1 that only depend on the text. */
function numbersFrom(text) {
  let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = 0xdeadbeef;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 597399067); b = Math.imul(b ^ code, 2869860233);
    c = Math.imul(c ^ code, 951274213); d = Math.imul(d ^ code, 2716044179);
    [a, b, c, d] = [b ^ (a >>> 15), c ^ (b >>> 13), d ^ (c >>> 17), a ^ (d >>> 14)];
  }
  const next = () => {
    const value = ((a + b) | 0) + d | 0;
    d = d + 1 | 0; a = b ^ (b >>> 9); b = c + (c << 3) | 0; c = (c << 21 | c >>> 11) + value | 0;
    return (value >>> 0) / 4294967296;
  };
  for (let i = 0; i < 15; i++) next();
  return next;
}

const radians = degrees => degrees * Math.PI / 180;
const number = value => String(Math.round(value * 100) / 100);
/** A point seen from the light, which sits at the top edge of the circle. */
const point = (radius, angle) => `${number(50 + radius * Math.sin(radians(angle)))} ${number(radius * Math.cos(radians(angle)))}`;

/** Where the rays and rings run. Corners too small to see in a menu are avoided. */
function leading(random) {
  let best;
  for (let attempt = 0; attempt < 32; attempt++) {
    const far = random() < .3, count = far ? 2 + Math.floor(random() * 2) : 2 + Math.floor(random() * 3);
    const cuts = Array.from({ length: count }, () => -58 + random() * 116).sort((x, y) => x - y);
    const light = 20 + random() * 12, first = light + 21 + random() * 18;
    const rings = far ? [first, first + 19 + random() * 8] : [first];
    const widths = cuts.map((cut, index) => cut - (index ? cuts[index - 1] : -76)).concat(76 - cuts[cuts.length - 1]);
    let corners = 0;
    for (const ring of rings) for (const cut of cuts) { const left = EDGE * Math.cos(radians(cut)) - ring; if (left > -4 && left < 15) corners++; }
    const score = Math.min(24, ...widths) - corners * 10;
    if (!best || score > best.score) best = { score, cuts, light, rings };
  }
  return best;
}

/** The colours of the panes: no two neighbours match, and every picture shows all three. */
function glass(random, cuts, zones, [, , first, second, deep]) {
  const [main, other] = random() < .5 ? [first, second] : [second, first], depth = random() < .6 ? 4 : 1.4;
  let rows = [];
  for (let attempt = 0; attempt < 16; attempt++) {
    rows = [];
    for (let zone = 0; zone < zones; zone++) {
      const row = [];
      for (let index = 0; index <= cuts.length; index++) {
        const weights = zone ? [[main, 2.4], [other, 2], [deep, depth]] : [[main, 4], [other, 3], [deep, index === 0 || index === cuts.length ? 3 : 1.2]];
        const options = weights.filter(([color]) => color !== row[index - 1] && color !== rows[zone - 1]?.[index]);
        let left = random() * options.reduce((sum, [, weight]) => sum + weight, 0), chosen = options[options.length - 1][0];
        for (const [color, weight] of options) { left -= weight; if (left <= 0) { chosen = color; break; } }
        row.push(chosen);
      }
      rows.push(row);
    }
    if (new Set(rows.flat()).size === 3) break;
  }
  return rows;
}

/** A complete, self-contained round picture. It never contains the seed. */
export function avatarSvg(seed) {
  const random = numbersFrom(String(seed).trim().toLowerCase());
  const palette = PALETTES[Math.floor(random() * PALETTES.length)], [lead, light] = palette;
  const turn = Math.floor(random() * 24) * 15, plan = leading(random);
  const edges = [-100, ...plan.cuts, 100], radii = [plan.light, ...plan.rings, 130], rows = glass(random, plan.cuts, radii.length - 1, palette);
  const panes = rows.flatMap((row, zone) => row.map((color, index) => {
    const near = radii[zone], away = radii[zone + 1], from = edges[index], to = edges[index + 1];
    return `<path d="M${point(near, from)}L${point(away, from)}A${number(away)} ${number(away)} 0 0 0 ${point(away, to)}L${point(near, to)}A${number(near)} ${number(near)} 0 0 1 ${point(near, from)}Z" fill="${color}"/>`;
  })).join('');
  const lines = plan.cuts.map(cut => `M${point(plan.light, cut)}L${point(130, cut)}`).join('')
    + radii.slice(0, -1).map(radius => `M${number(50 - radius)} 0A${number(radius)} ${number(radius)} 0 0 0 ${number(50 + radius)} 0`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="c"><circle cx="50" cy="50" r="50"/></clipPath><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="50" cy="0" r="104"><stop stop-color="#fff" stop-opacity=".46"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset=".56" stop-opacity="0"/><stop offset="1" stop-opacity=".34"/></radialGradient></defs>`
    + `<g clip-path="url(#c)"><g transform="rotate(${turn} 50 50)"><rect x="-50" y="-50" width="200" height="200" fill="${lead}"/>${panes}<circle cx="50" cy="0" r="${number(plan.light)}" fill="${light}"/><rect x="-50" y="-50" width="200" height="200" fill="url(#g)"/><path d="${lines}" fill="none" stroke="${lead}" stroke-width="3.2"/></g></g></svg>`;
}

const drawn = new Map();
/** The same picture as an address for an <img>. */
export function avatarUrl(seed) {
  const known = drawn.get(seed);
  if (known) return known;
  const url = `data:image/svg+xml,${encodeURIComponent(avatarSvg(seed))}`;
  if (drawn.size > 200) drawn.clear();
  drawn.set(seed, url);
  return url;
}
