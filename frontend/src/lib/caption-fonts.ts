import { ref } from 'vue';
import { CAPTION_FONT_FILES } from '../../../shared/caption-render.js';

/** True once the caption fonts are usable, so canvases redraw in the right face. */
export const captionFontsLoaded = ref(false);
let loading: Promise<void> | null = null;
/** Load the bundled caption fonts once. A face that fails falls back through its font stack. */
export function loadCaptionFonts() {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return Promise.resolve();
  return loading ??= Promise.all(CAPTION_FONT_FILES.map(async font => {
    try {
      const face = new FontFace(font.family, `url(/${font.path}) format('woff2')`, { style: font.style, weight: '100 900' });
      document.fonts.add(face);
      await face.load();
    } catch { /* The stack's next family draws instead. */ }
  })).then(() => { captionFontsLoaded.value = true; });
}
