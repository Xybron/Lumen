export type FontKind = 'sans' | 'headline' | 'serif' | 'display' | 'hand' | 'script' | 'mono' | 'basic';
export interface FontFile { file: string; subset: 'latin' | 'latin-ext' | 'capitals'; weight: string; style: 'normal' | 'italic'; /** Borrowed letters are made as tall as the font's own. */ size?: string }
export interface LumenFont {
  id: string; name: string; kind: FontKind;
  /** CSS names, ending in fonts that draw what this one lacks. */
  css: string;
  /** Where the letters it lacks come from: names for `fontFaces`. */
  rest: string[];
  /** How large a list writes its name beside the others: some letters are tiny, some very wide. */
  scale: number;
  weights: number[];
  /** It has slanted letters of its own. */
  italic: boolean;
  /** Empty for the fonts a computer already has. */
  faces: FontFile[];
}
export const FONT_KINDS: { id: FontKind; label: string }[];
export const WEIGHT_NAMES: Record<number, string>;
export const FONT_ID: RegExp;
export const FONTS: LumenFont[];
export const FONT_RANGES: Record<FontFile['subset'], string>;
export function familyName(id: string): string;
export function fontById(id?: string): LumenFont | undefined;
export function fontFaces(id: string): FontFile[];
export function fontStack(id?: string, other?: string): string;
export function closestWeight(id: string | undefined, weight: number): number;
export function basicFont(id: string): 'system' | 'arial' | 'verdana' | 'trebuchet' | 'georgia' | 'times' | 'courier';
