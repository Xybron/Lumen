import type { CreativeTheme, RecapBrand, RecapContent, RecapDesign, SocialContent, SocialShape } from './recap.js';
export const CREATIVE_THEMES: readonly CreativeTheme[];
export const SOCIAL_SIZES: Readonly<Record<SocialShape, [number, number]>>;
export function socialCardLabels(social: Pick<SocialContent, 'keys'> | null | undefined): string[];
export function socialFontGroups(theme: string): string[];
/** The post text: the caption, then the hashtags. */
export function socialCaption(social: Pick<SocialContent, 'caption' | 'hashtags'> | null | undefined): string;
/** One self-contained document of Social cards for the preview and the export. */
export function socialHTML(social: SocialContent, content: RecapContent, design: RecapDesign, brand?: RecapBrand, options?: { preview?: boolean; fonts?: Record<string, string> }): string;
