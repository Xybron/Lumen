import type { CreativeTheme, RecapDesign } from './recap.js';
export type CreativeGroup = 'Classic' | 'Bold' | 'Crafted';
export interface CreativeBackground {
  id: string; name: string;
  /** CSS for the small samples around the app, and the text colour on them. */
  swatch: string; ink: string;
  /** A picture in public/backgrounds, without its extension. */
  picture?: string;
  /** The full palette a renderer reads. */
  colors: Readonly<Record<string, any>>;
}
export interface CreativeStyle { id: CreativeTheme; name: string; group: CreativeGroup; font: string; caps?: boolean; backgrounds: readonly CreativeBackground[] }
type Look = { theme: string; background?: string };
export const CREATIVE_GROUPS: readonly CreativeGroup[];
export const CREATIVE_STYLES: readonly CreativeStyle[];
export const CREATIVE_THEMES: readonly CreativeTheme[];
export function creativeStyle(theme: string): CreativeStyle;
/** The background a design uses, or its style's own look. */
export function creativeBackground(design: Look): CreativeBackground;
/** The built-in picture a design needs, or null. */
export function creativePicture(design: Look): string | null;
/** CSS variables for a small sample of a design. */
export function creativeSample(design: Look): Record<`--sample-${'bg' | 'ink' | 'font' | 'case'}`, string>;
