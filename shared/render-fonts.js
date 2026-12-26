// Fonts for creative documents (the Social set and the study set). Rendered
// documents never load files: the app embeds the bundled faces it needs as data
// URIs. The expressive styles use faces the computer already has. Each stack then
// names a bundled open-licence lookalike, used where that face is missing (as on
// Windows), and common Windows fonts stand behind both.

/** Bundled faces under the app's public folder. `key` names the file in the fonts map when two faces share a family. */
export const RENDER_FONT_FILES = [
  { family: 'Lumen Montserrat', path: 'fonts/captions/Montserrat-Latin.woff2', style: 'normal', group: 'montserrat' },
  { family: 'Lumen Montserrat Ext', path: 'fonts/captions/Montserrat-LatinExt.woff2', style: 'normal', group: 'montserrat' },
  { family: 'Lumen Serif', path: 'fonts/captions/Fraunces-Italic-Latin.woff2', style: 'italic', group: 'serif' },
  { family: 'Lumen Serif Ext', path: 'fonts/captions/Fraunces-Italic-LatinExt.woff2', style: 'italic', group: 'serif' },
  { family: 'Lumen Mono', path: 'fonts/captions/JetBrainsMono-Latin.woff2', style: 'normal', group: 'mono' },
  { family: 'Lumen Mono Ext', path: 'fonts/captions/JetBrainsMono-LatinExt.woff2', style: 'normal', group: 'mono' },
  // Lookalikes keep the system face's weight and style, so both render alike. Futura
  // Condensed needs none: Impact, on every Windows computer, fits its titles more closely.
  { family: 'Lumen Marker Lookalike', path: 'fonts/captions/PermanentMarker-Regular.ttf', style: 'normal', group: 'marker', lookalike: true },
  { family: 'Lumen Hand Lookalike', path: 'fonts/captions/Kalam-Bold.ttf', style: 'normal', group: 'hand', lookalike: true },
  { family: 'Lumen Didot Lookalike', path: 'fonts/captions/PlayfairDisplay-Variable.ttf', style: 'normal', group: 'didot', lookalike: true },
  { family: 'Lumen Didot Lookalike', key: 'Lumen Didot Lookalike Italic', path: 'fonts/captions/PlayfairDisplay-Italic-Variable.ttf', style: 'italic', group: 'didot', lookalike: true },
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
  marker: "'Lumen Marker','Lumen Marker Lookalike','Ink Free','Segoe Print','Lumen Montserrat','Lumen Montserrat Ext',sans-serif",
  hand: "'Lumen Hand','Lumen Hand Lookalike','Segoe Print','Ink Free','Lumen Montserrat Ext',cursive",
  condensed: "'Lumen Condensed',Impact,'Arial Narrow','Lumen Montserrat Ext',sans-serif",
  futura: "'Lumen Futura','Century Gothic','Lumen Montserrat','Lumen Montserrat Ext',sans-serif",
  didot: "'Lumen Didot','Lumen Didot Lookalike','Bodoni MT',Didot,Georgia,'Lumen Serif Ext',serif",
  poster: "'Lumen Poster',Impact,'Arial Black','Lumen Montserrat Ext',sans-serif",
  swiss: "'Helvetica Neue',Helvetica,Arial,'Lumen Montserrat Ext',sans-serif",
  news: "'Times New Roman',Times,Georgia,serif",
};
/** The media type a bundled font file is embedded with. */
export const fontType = path => path.endsWith('.ttf') ? 'font/ttf' : 'font/woff2';
const FORMATS = { 'font/woff2': 'woff2', 'font/ttf': 'truetype' };
const embedded = value => typeof value === 'string' && /^data:font\/(?:woff2|ttf);base64,[A-Za-z0-9+/=]+$/.test(value);
const source = value => `url(${value}) format('${FORMATS[value.slice(5, value.indexOf(';'))]}')`;
/** @font-face rules for the font groups a style uses. `fonts` maps each file's key (or family) to a woff2 or TrueType data URI. */
export function fontFaceCSS(fonts = {}, groups = []) {
  const wanted = new Set(groups);
  let css = '';
  for (const face of RENDER_FONT_FILES) {
    const data = fonts[face.key ?? face.family];
    if (!wanted.has(face.group) || !embedded(data)) continue;
    css += `@font-face{font-family:'${face.family}';src:${source(data)};${face.lookalike ? '' : 'font-weight:100 900;'}font-style:${face.style};font-display:block}`;
  }
  for (const face of SYSTEM_FACES) {
    if (wanted.has(face.group)) css += `@font-face{font-family:'${face.family}';src:${face.names.map(name => `local('${name}')`).join(',')};font-style:${face.style ?? 'normal'};font-display:block}`;
  }
  // Didot's stand-in draws small old-style figures unless asked for full-height ones.
  if (wanted.has('didot')) css += '*{font-variant-numeric:lining-nums!important}';
  return css;
}
