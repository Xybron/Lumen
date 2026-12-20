// Fonts for creative documents (the Social set and the study set). Rendered
// documents never load files: the app embeds the bundled faces it needs as data
// URIs, and the expressive styles use faces the computer already has, with
// common Windows fonts behind them. A bundled file for one of those families,
// added later under the same name, is used before the system face.

/** Bundled faces under the app's public folder, by family. */
export const RENDER_FONT_FILES = [
  { family: 'Lumen Montserrat', path: 'fonts/captions/Montserrat-Latin.woff2', style: 'normal', group: 'montserrat' },
  { family: 'Lumen Montserrat Ext', path: 'fonts/captions/Montserrat-LatinExt.woff2', style: 'normal', group: 'montserrat' },
  { family: 'Lumen Serif', path: 'fonts/captions/Fraunces-Italic-Latin.woff2', style: 'italic', group: 'serif' },
  { family: 'Lumen Serif Ext', path: 'fonts/captions/Fraunces-Italic-LatinExt.woff2', style: 'italic', group: 'serif' },
  { family: 'Lumen Mono', path: 'fonts/captions/JetBrainsMono-Latin.woff2', style: 'normal', group: 'mono' },
  { family: 'Lumen Mono Ext', path: 'fonts/captions/JetBrainsMono-LatinExt.woff2', style: 'normal', group: 'mono' },
];
const SYSTEM_FACES = [
  { family: 'Lumen Marker', names: ['MarkerFelt-Wide', 'Marker Felt Wide'], group: 'marker' },
  { family: 'Lumen Hand', names: ['Noteworthy-Bold', 'Noteworthy Bold'], group: 'hand' },
  { family: 'Lumen Condensed', names: ['Futura-CondensedExtraBold', 'Futura Condensed ExtraBold'], group: 'condensed' },
  { family: 'Lumen Futura', names: ['Futura-Bold', 'Futura Bold'], group: 'futura' },
  { family: 'Lumen Didot', names: ['Didot'], group: 'didot' },
  { family: 'Lumen Didot', names: ['Didot-Italic', 'Didot Italic'], group: 'didot', style: 'italic' },
  { family: 'Lumen Poster', names: ['Impact'], group: 'poster' },
];
// Each stack ends in a bundled face that carries accented and Twi letters (ɛ, ɔ).
export const FONT_STACKS = {
  montserrat: "'Lumen Montserrat','Lumen Montserrat Ext',Arial,sans-serif",
  serif: "'Lumen Serif','Lumen Serif Ext',Georgia,serif",
  mono: "'Lumen Mono','Lumen Mono Ext',Menlo,Consolas,monospace",
  marker: "'Lumen Marker','Ink Free','Segoe Print','Lumen Montserrat','Lumen Montserrat Ext',sans-serif",
  hand: "'Lumen Hand','Segoe Print','Ink Free','Lumen Montserrat Ext',cursive",
  condensed: "'Lumen Condensed',Impact,'Arial Narrow','Lumen Montserrat Ext',sans-serif",
  futura: "'Lumen Futura','Century Gothic','Lumen Montserrat','Lumen Montserrat Ext',sans-serif",
  didot: "'Lumen Didot','Bodoni MT',Didot,Georgia,'Lumen Serif Ext',serif",
  poster: "'Lumen Poster',Impact,'Arial Black','Lumen Montserrat Ext',sans-serif",
  swiss: "'Helvetica Neue',Helvetica,Arial,'Lumen Montserrat Ext',sans-serif",
};
const embedded = value => typeof value === 'string' && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(value);
/** @font-face rules for the font groups a style uses. `fonts` maps family to a woff2 data URI. */
export function fontFaceCSS(fonts = {}, groups = []) {
  const wanted = new Set(groups);
  let css = '';
  for (const face of RENDER_FONT_FILES) {
    if (wanted.has(face.group) && embedded(fonts[face.family])) css += `@font-face{font-family:'${face.family}';src:url(${fonts[face.family]}) format('woff2');font-weight:100 900;font-style:${face.style};font-display:block}`;
  }
  for (const face of SYSTEM_FACES) {
    if (!wanted.has(face.group)) continue;
    const bundled = face.style ? fonts[`${face.family} Italic`] : fonts[face.family];
    const sources = [...(embedded(bundled) ? [`url(${bundled}) format('woff2')`] : []), ...face.names.map(name => `local('${name}')`)];
    css += `@font-face{font-family:'${face.family}';src:${sources.join(',')};font-style:${face.style ?? 'normal'};font-display:block}`;
  }
  return css;
}
