export interface RenderFontFile { family: string; key?: string; path: string; style: 'normal' | 'italic'; group: string; lookalike?: boolean }
/** Bundled faces under the app's public folder. `key` names the file in the fonts map when two faces share a family. */
export const RENDER_FONT_FILES: readonly RenderFontFile[];
export const FONT_STACKS: Readonly<Record<string, string>>;
/** The media type a bundled font file is embedded with. */
export function fontType(path: string): 'font/ttf' | 'font/woff2';
/** @font-face rules for the font groups a style uses. `fonts` maps each file's key (or family) to a woff2 or TrueType data URI. */
export function fontFaceCSS(fonts?: Record<string, string>, groups?: readonly string[]): string;
