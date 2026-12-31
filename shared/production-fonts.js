import { basicFont, fontById } from './fonts.js';

// Lumen up to 1.1.31 knows seven fonts and three cases, and refuses to open scenes that say anything
// else. So scenes are saved with the nearest of those, and what was really chosen goes into a small
// file beside them. An older Lumen opens the scenes as before, and this one puts the choices back.
// The copyright line of a Bible goes the same way: Lumen up to 1.1.36 refuses a design that names it.

const OLD_FONTS = new Set(['system', 'arial', 'verdana', 'trebuchet', 'georgia', 'times', 'courier']);
/** Calls back for every text style in a document, with a path that stays the same when lists are reordered. */
function eachStyle(value, visit, path = '') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) { value.forEach((entry, index) => eachStyle(entry, visit, `${path}/${entry?.id ?? index}`)); return; }
  if (typeof value.fontFamily === 'string' || typeof value.textTransform === 'string' || path.endsWith('/scripture')) visit(value, path);
  for (const [key, entry] of Object.entries(value)) eachStyle(entry, visit, `${path}/${key}`);
}

/** A document any Lumen opens, and what it had to leave out. */
export function withoutNewFonts(document) {
  const plain = structuredClone(document), kept = {};
  eachStyle(plain, (style, path) => {
    const choice = {};
    if (style.fontFamily && !OLD_FONTS.has(style.fontFamily)) { choice.font = style.fontFamily; choice.shown = style.fontFamily = fontById(style.fontFamily) ? basicFont(style.fontFamily) : 'system'; }
    if (style.textTransform === 'capitalize') { choice.case = 'capitalize'; style.textTransform = 'none'; }
    if (path.endsWith('/scripture') && style.attribution) { choice.copyright = style.attribution; delete style.attribution; }
    if (choice.font || choice.case || choice.copyright) kept[path] = choice;
  });
  return { plain, kept };
}

/** Puts the choices back. One that was changed since, by an older Lumen, stays as it was changed. */
export function withNewFonts(plain, kept) {
  const document = structuredClone(plain);
  eachStyle(document, (style, path) => {
    const choice = Object.hasOwn(kept ?? {}, path) ? kept[path] : undefined;
    if (choice?.font && style.fontFamily === choice.shown) style.fontFamily = choice.font;
    if (choice?.case && style.textTransform === 'none') style.textTransform = choice.case;
    if (choice?.copyright && path.endsWith('/scripture')) style.attribution = choice.copyright;
  });
  return document;
}
