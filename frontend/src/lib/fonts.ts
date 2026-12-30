import { ref } from 'vue';
import { closestWeight, familyName, fontById, fontFaces, FONT_RANGES, type LumenFont } from '../../../shared/fonts.js';

/** A font as a text uses it. */
export interface FontUse { id?: string; weight: number; italic?: boolean }

const added = new Set<string>(), used = new Set<string>(), arrived = new Set<string>();
/** The CSS names of fonts that texts were drawn with. A list that only shows fonts is not one of them. */
const drawn = new Set(['Inter']);
/** Goes up when the letters of a drawn font arrive: text measured or painted before that is done again. */
export const fontVersion = ref(0);
const inPage = typeof document !== 'undefined' && typeof FontFace !== 'undefined';
if (inPage) document.fonts.addEventListener('loadingdone', event => {
  if (event.fontfaces.some(face => drawn.has(face.family.replace(/["']/g, '')))) fontVersion.value++;
});

/** Makes a font known to this page. Its files are fetched when a text first needs them, never up front. */
export function addFont(id: string) {
  if (added.has(id)) return;
  added.add(id);
  if (!inPage) return;
  for (const face of fontFaces(id)) document.fonts.add(new FontFace(familyName(id), `url("/${face.file}") format("woff2")`,
    { style: face.style, weight: face.weight, unicodeRange: FONT_RANGES[face.subset], display: 'block', ...(face.size && { sizeAdjust: face.size }) }));
}
/** The names a text is drawn with: its font, then those that draw the letters it lacks. */
const names = (font: LumenFont) => [font.id, ...font.rest];

/** The CSS names to draw a text with, or those of `other` for a font this Lumen does not know. */
export function fontNames(id: string | undefined, other = 'system') {
  const font = fontById(id) ?? fontById(other)!;
  // Painting asks for every text of every picture, so only the first time costs anything.
  if (font.faces.length && !used.has(font.id)) {
    used.add(font.id);
    for (const name of names(font)) { addFont(name); drawn.add(familyName(name)); }
  }
  return font.css;
}
/** The weight a text is drawn with: one the font has, so no browser thickens letters by itself. */
export const drawnWeight = (id: string | undefined, weight: number) => fontById(id)?.faces.length ? closestWeight(id, weight) : weight;

/** Waits until these fonts can be drawn, so the audience never sees a stand-in. It never waits
 * longer than the limit: a missing file must not hold a picture back. Null when all are here. */
export function fontsReady(uses: Iterable<FontUse>, limitMs = 1000): Promise<void> | null {
  if (!inPage) return null;
  const loading: Promise<unknown>[] = [];
  for (const { id, weight, italic } of uses) {
    const font = fontById(id);
    if (!font?.faces.length) continue;
    const style = `${italic ? 'italic ' : ''}${closestWeight(id, weight)} 16px`, key = `${style} ${font.id}`;
    if (arrived.has(key)) continue;
    names(font).forEach(addFont);
    // Letters such as ɛ and Ɛ come from the next font where this one has none.
    loading.push(Promise.allSettled(names(font).map((name, place) => document.fonts.load(`${style} ${familyName(name)}`, place ? 'ɛƐ' : 'Aɛ')))
      .then(() => arrived.add(key)));
  }
  if (!loading.length) return null;
  return Promise.race([Promise.all(loading).then(() => {}), new Promise<void>(resolve => { setTimeout(resolve, limitMs); })]);
}
