import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RENDER_FONT_FILES, fontType } from '../../shared/render-fonts.js';
import { FRONTEND_DIST, ROOT } from './paths.js';

const roots = [FRONTEND_DIST, path.join(ROOT, 'frontend', 'public')];
const bundled = (name: string) => roots.map(root => path.join(root, name)).find(candidate => existsSync(candidate));
let cached: Promise<Record<string, string>> | undefined;
/** The bundled faces as data URIs for self-contained creative exports (built app or source checkout). */
export function renderFonts(): Promise<Record<string, string>> {
  cached ??= (async () => {
    const fonts: Record<string, string> = {};
    for (const font of RENDER_FONT_FILES) {
      const file = bundled(font.path);
      // A missing face falls back in the style's font stack rather than failing an export.
      try { if (file) fonts[font.key ?? font.family] = `data:${fontType(font.path)};base64,${(await fs.readFile(file)).toString('base64')}`; else console.warn('[recap] Font unavailable:', font.family); }
      catch { console.warn('[recap] Font unreadable:', font.family); }
    }
    return fonts;
  })();
  return cached;
}
/** The built-in picture behind a design as a data URI, or '' for a style that draws its own. */
export async function renderPicture(name: string | null): Promise<string> {
  const file = name && /^[a-z0-9-]+$/.test(name) ? bundled(`backgrounds/${name}.jpg`) : undefined;
  // Without its picture a card keeps the style's colours rather than failing an export.
  try { if (file) return `data:image/jpeg;base64,${(await fs.readFile(file)).toString('base64')}`; if (name) console.warn('[recap] Picture unavailable:', name); }
  catch { console.warn('[recap] Picture unreadable:', name); }
  return '';
}
