import { RENDER_FONT_FILES } from '../../../shared/render-fonts.js';

let cached: Promise<Record<string, string>> | undefined;
const dataURL = (buffer: ArrayBuffer) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(new Blob([buffer], { type: 'font/woff2' }));
});
/** The bundled faces as data URIs, for isolated creative previews that cannot load app files. */
export function renderFonts(): Promise<Record<string, string>> {
  cached ??= Promise.all(RENDER_FONT_FILES.map(async font => {
    try {
      const response = await fetch(`/${font.path}`);
      return response.ok ? [font.family, await dataURL(await response.arrayBuffer())] as const : null;
    } catch { return null; }
  })).then(entries => Object.fromEntries(entries.filter(entry => entry !== null)));
  return cached;
}
