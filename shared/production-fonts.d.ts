import type { ScriptureTextStyle } from './production.js';
/** Choices an older Lumen does not know, by their place in the document: fonts, a case, the copyright line of a Bible. */
export type KeptFonts = Record<string, { font?: string; shown?: string; case?: 'capitalize'; copyright?: ScriptureTextStyle }>;
export function withoutNewFonts<T>(document: T): { plain: T; kept: KeptFonts };
export function withNewFonts<T>(plain: T, kept?: KeptFonts | null): T;
