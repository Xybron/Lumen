import { creativeSample, creativeStyle } from '../../../shared/creative-styles.js';
import type { RecapDesign } from '../../../shared/recap.js';
import '@/styles/creative-sample.css';

export type CreativeLook = Pick<RecapDesign, 'theme' | 'background'>;
/** The small cover of a style and background, drawn by scripts/render-creatives.mjs. */
export const creativeCover = (theme: string, background: string) => `/creatives/${theme}-${background}.webp`;
/** CSS variables for a small sample of a design. With a title and the room it has, the
    lettering is sized so its longest word stays whole. */
export function sampleStyle(design: CreativeLook, title = '', width = 0, size = 0): Record<string, string> {
  const { caps, font } = creativeStyle(design.theme), wide = caps ? .76 : /Montserrat|Futura/.test(font) ? .68 : .6;
  const longest = Math.max(1, ...title.split(/\s+/).map(word => word.length));
  return { ...creativeSample(design), ...(size ? { '--sample-size': `${Math.min(size, width / (longest * wide)).toFixed(1)}px` } : {}) };
}
