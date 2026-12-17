import type { ClipCaptionStyle } from './clips';
export const CAPTION_LINE_HEIGHT: number;
export const CAPTION_POP_SCALE: number;
export function captionTransparent(color: string): boolean;
export function fitCaptionFont(texts: readonly string[], style: Pick<ClipCaptionStyle, 'animation' | 'background'>, boxWidth: number, boxHeight: number, basePx: number, measure: (text: string, px: number) => number): number;
