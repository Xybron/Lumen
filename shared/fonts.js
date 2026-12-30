import { FONT_LIBRARY } from './font-library.js';

// Every font Lumen offers, sorted by kind. The library's files come with the app, so text looks the
// same on every Mac and Windows PC, also without internet. The basic fonts are the ones both have.

export const FONT_KINDS = [
  { id: 'sans', label: 'Sans serif' }, { id: 'headline', label: 'Headline' }, { id: 'serif', label: 'Serif' },
  { id: 'display', label: 'Display' }, { id: 'hand', label: 'Handwriting' }, { id: 'script', label: 'Script' },
  { id: 'mono', label: 'Mono' }, { id: 'basic', label: 'Basic' },
];
export const WEIGHT_NAMES = { 100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' };
/** Saved fonts are checked by shape, not against this list: a later Lumen may know more of them. */
export const FONT_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

const BASIC = [
  ['system', 'System', '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif'],
  ['arial', 'Arial', 'Arial, Helvetica, sans-serif'],
  ['verdana', 'Verdana', 'Verdana, Geneva, sans-serif'],
  ['trebuchet', 'Trebuchet MS', '"Trebuchet MS", Arial, sans-serif'],
  ['georgia', 'Georgia', 'Georgia, "Times New Roman", serif'],
  ['times', 'Times New Roman', '"Times New Roman", Times, serif'],
  ['courier', 'Courier New', '"Courier New", Courier, monospace'],
];
const GENERIC = { sans: 'system-ui, -apple-system, sans-serif', headline: 'sans-serif', serif: 'Georgia, serif', display: 'sans-serif', hand: 'cursive', script: 'cursive', mono: 'monospace' };
const numbers = value => value ? value.split(',').map(Number) : [];
const steps = value => {
  if (!value.includes('-')) return numbers(value);
  const [low, high] = value.split('-').map(Number);
  return Object.keys(WEIGHT_NAMES).map(Number).filter(weight => weight >= low && weight <= high);
};

/** The name a page knows a font by. Inter is the app's own: only its slanted letters are in the library. */
export const familyName = id => id === 'inter' ? 'Inter' : `lumen-${id}`;
/** A font's files. The first and last weight reach to the ends, so a browser never thickens letters by itself. */
function faces(id, weights, italics, extended) {
  return [['normal', id === 'inter' ? '' : weights], ['italic', italics]].flatMap(([style, value]) => {
    if (!value) return [];
    const files = value.includes('-') ? [['wght', '100 900']]
      : numbers(value).map((weight, at, all) => [weight, `${at ? weight : 100} ${at === all.length - 1 ? 900 : weight}`]);
    return files.flatMap(([file, weight]) => (extended ? ['latin', 'latin-ext'] : ['latin'])
      .map(subset => ({ file: `fonts/library/${id}/${id}-${subset}-${file}-${style}.woff2`, subset, weight, style })));
  });
}

/** Narrow letters: two fonts of one weight each. The second one's are a little taller. */
const NARROW = [['fjalla-one', '100 500', 1, 1], ['anton', '600 900', .92, .97]];
const rows = new Map(FONT_LIBRARY.map(row => [row[0], row])), borrowed = new Map();
/** Few fonts have letters such as ɛ and ɔ. The others borrow them from one that looks alike, as thick and
 * as tall as their own: ['montserrat', 800, 98, 101] is Montserrat, always at 800 (0: at the weight of the
 * text), with small letters at 98 % and capitals at 101 %. 'eb-garamond italic' is its slanted letters. */
function borrow([name, weight, small, capital]) {
  const id = [name.replace(' ', '-'), weight, small, capital].join('-'), [font, slanted] = name.split(' ');
  const parts = font === 'narrow' ? NARROW : [[font, weight ? String(weight) : '', 1, 1]];
  borrowed.set(id, parts.flatMap(([from, range, less, lessCapital]) => {
    const [, , , weights, italics, extended] = rows.get(from);
    return faces(from, weights, italics, !!extended).filter(face => !slanted || face.style === 'italic').flatMap(face => {
      const own = { ...face, style: slanted ? 'normal' : face.style, weight: range || face.weight }, size = value => `${Math.round(value * 10) / 10}%`;
      return [{ ...own, size: size(small * less) }, ...(face.subset === 'latin-ext' ? [{ ...own, subset: 'capitals', size: size(capital * lessCapital) }] : [])];
    });
  }));
  return id;
}

export const FONTS = [
  ...FONT_LIBRARY.map(([id, name, kind, weights, italics, extended, letters, scale = 1]) => {
    const rest = [...(letters ? [borrow(letters)] : []), kind === 'serif' ? 'noto-serif' : 'inter'].filter(other => other !== id);
    return { id, name, kind, rest, scale, weights: steps(weights), italic: !!italics, faces: faces(id, weights, italics, !!extended),
      css: [id, ...rest].map(familyName).join(', ') + `, ${GENERIC[kind]}` };
  }),
  ...BASIC.map(([id, name, css]) => ({ id, name, kind: 'basic', rest: [], scale: 1, weights: id === 'system' ? [400, 500, 600, 700, 800, 900] : [400, 700], italic: true, faces: [], css })),
];
const known = new Map(FONTS.map(font => [font.id, font]));
export const fontById = id => known.get(id);
/** The files behind a font's id, or behind one of the names in its `rest`. */
export const fontFaces = id => borrowed.get(id) ?? known.get(id)?.faces ?? [];
/** The font's CSS names, or those of `other` for a font this Lumen does not know. */
export const fontStack = (id, other = 'system') => (known.get(id) ?? known.get(other)).css;
/** The weight a font really has that comes closest to the wanted one. */
export const closestWeight = (id, weight) => (known.get(id) ?? known.get('system')).weights
  .reduce((best, step) => Math.abs(step - weight) < Math.abs(best - weight) ? step : best);

/** Letters by file, as the catalogue cuts them: a browser fetches the second file only when a word needs it. */
export const FONT_RANGES = {
  latin: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  'latin-ext': 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
  // Ŋ Ɔ Ɖ Ɛ Ƒ Ɣ Ʋ: borrowed capitals have a size of their own, so they come after the small letters.
  capitals: 'U+014A, U+0186, U+0189, U+0190-0191, U+0194, U+01B2',
};

/** The nearest basic font: what a Lumen from before the library (up to 1.1.31) shows instead. */
export function basicFont(id) {
  const kind = known.get(id)?.kind;
  if (kind === 'basic') return id;
  return kind === 'serif' || kind === 'script' ? 'georgia' : kind === 'mono' ? 'courier' : kind === 'hand' ? 'trebuchet' : 'arial';
}
