import { RENDER_FONT_FILES, fontType } from '../../../shared/render-fonts.js';

let cached: Promise<Record<string, string>> | undefined;
const dataURL = (buffer: ArrayBuffer, type: string) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(new Blob([buffer], { type }));
});
/** The bundled faces as data URIs, for isolated creative previews that cannot load app files. */
export function renderFonts(): Promise<Record<string, string>> {
  cached ??= Promise.all(RENDER_FONT_FILES.map(async font => {
    try {
      const response = await fetch(`/${font.path}`);
      return response.ok ? [font.key ?? font.family, await dataURL(await response.arrayBuffer(), fontType(font.path))] as const : null;
    } catch { return null; }
  })).then(entries => Object.fromEntries(entries.filter(entry => entry !== null)));
  return cached;
}
const pictures = new Map<string, Promise<string>>();
/** The built-in picture behind a design as a data URI, or '' for a style that draws its own. */
export function renderPicture(name: string | null): Promise<string> {
  if (!name) return Promise.resolve('');
  const known = pictures.get(name);
  if (known) return known;
  const loading = fetch(`/backgrounds/${name}.jpg`).then(async response => response.ok ? dataURL(await response.arrayBuffer(), 'image/jpeg') : '').catch(() => '');
  pictures.set(name, loading);
  // A picture that did not load is asked for again next time.
  void loading.then(value => { if (!value) pictures.delete(name); });
  return loading;
}
