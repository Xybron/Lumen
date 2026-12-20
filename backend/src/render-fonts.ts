import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RENDER_FONT_FILES, fontType } from '../../shared/render-fonts.js';
import { FRONTEND_DIST, ROOT } from './paths.js';

let cached: Promise<Record<string, string>> | undefined;
/** The bundled faces as data URIs for self-contained creative exports (built app or source checkout). */
export function renderFonts(): Promise<Record<string, string>> {
  cached ??= (async () => {
    const roots = [FRONTEND_DIST, path.join(ROOT, 'frontend', 'public')], fonts: Record<string, string> = {};
    for (const font of RENDER_FONT_FILES) {
      const file = roots.map(root => path.join(root, font.path)).find(candidate => existsSync(candidate));
      // A missing face falls back in the style's font stack rather than failing an export.
      try { if (file) fonts[font.key ?? font.family] = `data:${fontType(font.path)};base64,${(await fs.readFile(file)).toString('base64')}`; else console.warn('[recap] Font unavailable:', font.family); }
      catch { console.warn('[recap] Font unreadable:', font.family); }
    }
    return fonts;
  })();
  return cached;
}
