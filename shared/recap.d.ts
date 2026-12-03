export type RecapSectionKind = 'summary' | 'teachings' | 'lesson' | 'references' | 'application' | 'declaration' | 'closing';
export interface RecapSection { kind: RecapSectionKind; heading: string; paragraphs: string[]; points: string[] }
export interface RecapContent { title: string; preacher: string; mainScripture: string; serviceDate: string; sections: RecapSection[]; reviewNotes: string[] }
export interface RecapDesign { theme: 'verdant' | 'aurora' | 'ember' | 'editorial'; shape: 'portrait' | 'square' | 'story' | 'landscape'; pdfOrientation: 'portrait' | 'landscape'; logo: boolean; pageNumbers: boolean; footer: string }
export interface NotesRecap { id?: string; revision: number; updatedAt: string; generatedAt: string; model: string; source: { text: string; hash: string; phrases: number }; content: RecapContent; design: RecapDesign }
export interface RecapBrand { name: string; logo?: string }
export const defaultRecapDesign: RecapDesign;
export function recapText(content: RecapContent, options?: { whatsapp?: boolean; emojis?: boolean }): string;
export function recapHTML(content: RecapContent, design: RecapDesign, brand?: RecapBrand, format?: 'images' | 'pdf', preview?: boolean): string;

export interface RecapSummary { id: string; title: string; updatedAt: string; generatedAt: string; design: RecapDesign; headings: string[]; excerpt: string }
export interface NotesLibraryEntry { itemId: string; title: string; excerpt: string; updatedAt: string; phrases: number; recaps: RecapSummary[] }
