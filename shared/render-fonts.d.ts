export interface RenderFontFile { family: string; path: string; style: 'normal' | 'italic'; group: string }
/** Bundled faces under the app's public folder, by family. */
export const RENDER_FONT_FILES: readonly RenderFontFile[];
export const FONT_STACKS: Readonly<Record<string, string>>;
/** @font-face rules for the font groups a style uses. `fonts` maps family to a woff2 data URI. */
export function fontFaceCSS(fonts?: Record<string, string>, groups?: readonly string[]): string;
