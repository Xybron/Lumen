/** Font and case choices an older Lumen does not know, by their place in the document. */
export type KeptFonts = Record<string, { font?: string; shown?: string; case?: 'capitalize' }>;
export function withoutNewFonts<T>(document: T): { plain: T; kept: KeptFonts };
export function withNewFonts<T>(plain: T, kept?: KeptFonts | null): T;
