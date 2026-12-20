export type RecapSectionKind = 'summary' | 'teachings' | 'lesson' | 'references' | 'application' | 'declaration' | 'closing';
export interface RecapSection { kind: RecapSectionKind; heading: string; paragraphs: string[]; points: string[] }
export interface RecapContent { title: string; preacher: string; mainScripture: string; serviceDate: string; sections: RecapSection[]; reviewNotes: string[] }
export type CreativeTheme = 'verdant' | 'aurora' | 'ember' | 'editorial' | 'pinboard' | 'headline' | 'glow' | 'riso' | 'notebook' | 'luxe';
export type SocialShape = 'portrait' | 'square' | 'story';
export interface RecapDesign { theme: CreativeTheme; shape: 'portrait' | 'square' | 'story' | 'landscape'; socialShape: SocialShape; pdfOrientation: 'portrait' | 'landscape'; logo: boolean; pageNumbers: boolean; footer: string }
/** A key point card. Words wrapped in *stars* are the ones a style highlights. */
export interface SocialKey { statement: string; line: string; refs: string[] }
/** The short Social set: a cover, one or two key points and This week. */
export interface SocialContent { title: string; hook: string; keys: SocialKey[]; week: { statement: string; actions: string[]; refs: string[] }; cta: { title: string; detail: string }; caption: string; hashtags: string[]; origin: 'ai' | 'draft'; generatedAt: string }
export interface NotesRecap { id?: string; revision: number; updatedAt: string; generatedAt: string; model: string; source: { text: string; hash: string; phrases: number }; content: RecapContent; design: RecapDesign; social?: SocialContent | null }
export interface RecapBrand { name: string; logo?: string }
export const defaultRecapDesign: RecapDesign;
export function recapText(content: RecapContent, options?: { whatsapp?: boolean; emojis?: boolean }): string;
/** `fonts` maps a bundled family (see shared/render-fonts.js) to its woff2 data URI. */
export function recapHTML(content: RecapContent, design: RecapDesign, brand?: RecapBrand, format?: 'images' | 'pdf', preview?: boolean, fonts?: Record<string, string>): string;

export interface RecapSummary { id: string; title: string; updatedAt: string; generatedAt: string; design: RecapDesign; headings: string[]; excerpt: string }
export interface NotesLibraryEntry { itemId: string; title: string; excerpt: string; updatedAt: string; phrases: number; recaps: RecapSummary[] }
