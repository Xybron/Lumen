import type { LayerTextShadow, LayerTextStroke } from './production';

/** How a text looks. What is not set comes from the slide's layout. Sizes and
 * distances are pixels on the 1920 × 1080 slide. */
export interface TextLook {
  fontFamily?: string; // an id from fonts.js
  fontSize?: number;
  fontWeight?: number;
  italic?: boolean;
  underline?: boolean;
  lineHeight?: number; // times the font size
  letterSpacing?: number;
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  color?: string;
  align?: 'left' | 'center' | 'right';
}
/** A slide's text settings: for all of its texts, and per text where one differs. */
export interface Typography extends Omit<TextLook, 'fontSize'> {
  /** The steps of Lumen up to 1.1.31. They stay filled in, so those versions show nearly the same. */
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  weight?: number; // the title's, likewise
  /** All sizes together: 1 is the layout's own size. Takes the place of `size`. */
  scale?: number;
  /** Texts aligned to one side all start at the slide's margin. Slides aligned by an
   * older Lumen keep each text in its own column until someone aligns them again. */
  lineUp?: boolean;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  width?: number; // percent of the slide
  gap?: number; // between texts
  textStroke?: LayerTextStroke;
  textShadow?: LayerTextShadow | null; // null: none, not even the soft one of the layout
  label?: TextLook;
  title?: TextLook;
  body?: TextLook;
  reference?: TextLook;
}
