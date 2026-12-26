export type RecapSectionKind = 'summary' | 'teachings' | 'lesson' | 'references' | 'application' | 'declaration' | 'closing';
export interface RecapSection { kind: RecapSectionKind; heading: string; paragraphs: string[]; points: string[] }
export interface RecapContent { title: string; preacher: string; mainScripture: string; serviceDate: string; sections: RecapSection[]; reviewNotes: string[] }
/** The styles in shared/creative-styles.js. */
export type CreativeTheme = 'verdant' | 'aurora' | 'ember' | 'editorial' | 'luxe' | 'bento' | 'headline' | 'glow' | 'riso' | 'blocks' | 'groove' | 'cinema' | 'pinboard' | 'notebook' | 'papercut' | 'glass' | 'frontpage' | 'botanical';
export type SocialShape = 'portrait' | 'square' | 'story';
/** `background` is one of the style's backgrounds; without it the style keeps its own look. */
export interface RecapDesign { theme: CreativeTheme; background?: string; shape: 'portrait' | 'square' | 'story' | 'landscape'; socialShape: SocialShape; pdfOrientation: 'portrait' | 'landscape'; logo: boolean; pageNumbers: boolean; footer: string }
/** A key point card. Words wrapped in *stars* are the ones a style highlights. */
export interface SocialKey { statement: string; line: string; refs: string[] }
/** The scriptures used in the sermon, one line each: "Genesis 1:26 — God gives people dominion". An empty title uses the usual one. */
export interface SocialScriptures { title: string; refs: string[] }
/** The short Social set: a cover, up to three key points, This week and the scriptures used. */
export interface SocialContent { title: string; hook: string; keys: SocialKey[]; scriptures?: SocialScriptures; week: { statement: string; actions: string[]; refs: string[] }; cta: { title: string; detail: string }; caption: string; hashtags: string[]; origin: 'ai' | 'draft'; generatedAt: string }
export interface NotesRecap { id?: string; revision: number; updatedAt: string; generatedAt: string; model: string; source: { text: string; hash: string; phrases: number }; content: RecapContent; design: RecapDesign; social?: SocialContent | null }
export interface RecapBrand { name: string; logo?: string }
export const defaultRecapDesign: RecapDesign;
export function recapText(content: RecapContent, options?: { whatsapp?: boolean; emojis?: boolean }): string;
/** `fonts` maps a bundled family (see shared/render-fonts.js) to its woff2 data URI; `picture` is the design's built-in picture as a JPEG data URI. */
export function recapHTML(content: RecapContent, design: RecapDesign, brand?: RecapBrand, format?: 'images' | 'pdf', preview?: boolean, fonts?: Record<string, string>, picture?: string): string;
/** A built-in picture's data URI, or an empty string for anything else. */
export function localPicture(value: unknown): string;

export interface RecapSummary { id: string; title: string; updatedAt: string; generatedAt: string; design: RecapDesign; headings: string[]; excerpt: string }
export interface NotesLibraryEntry { itemId: string; title: string; excerpt: string; updatedAt: string; phrases: number; recaps: RecapSummary[] }
