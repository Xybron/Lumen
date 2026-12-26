import type { CreativeTheme, RecapBrand, RecapContent, RecapDesign, SocialContent, SocialShape } from './recap.js';
export const CREATIVE_THEMES: readonly CreativeTheme[];
export const SOCIAL_SIZES: Readonly<Record<SocialShape, [number, number]>>;
export const SOCIAL_KEYS: number;
export const SOCIAL_SCRIPTURES: number;
type Cards = Pick<SocialContent, 'keys' | 'scriptures'> | null | undefined;
export interface SocialCard { kind: 'cover' | 'key' | 'week' | 'scriptures'; key: number; label: string }
/** What each card is, in order. A set without references has no Scriptures page. */
export function socialCards(social: Cards): SocialCard[];
export function socialCardLabels(social: Cards): string[];
/** The Scriptures page's own heading, or the usual one. */
export function scripturesTitle(social: Pick<SocialContent, 'scriptures'> | null | undefined): string;
export function socialFontGroups(theme: string): string[];
/** The post text: the caption, then the hashtags. */
export function socialCaption(social: Pick<SocialContent, 'caption' | 'hashtags'> | null | undefined): string;
/** One self-contained document of Social cards for the preview and the export. */
export function socialHTML(social: SocialContent, content: RecapContent, design: RecapDesign, brand?: RecapBrand, options?: { preview?: boolean; fonts?: Record<string, string>; picture?: string }): string;
