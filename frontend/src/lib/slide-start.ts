import { fontById } from '../../../shared/fonts.js';
import type { Item, Settings, Typography } from '../types';
import { carriedLook, nearestStep } from './slide-text';

/** The four fonts of the presentation defaults up to 1.1.31, by the names it saved. */
const NAMES: Record<string, string> = { Inter: 'inter', 'system-ui': 'system', Georgia: 'georgia', 'JetBrains Mono': 'jetbrains-mono' };
export const settingsFont = (saved: string) => NAMES[saved] ?? (fontById(saved) ? saved : 'inter');
/** An older Lumen shows these names again, and any other font by its id. */
export const savedFont = (id: string) => Object.keys(NAMES).find(name => NAMES[name] === id) ?? id;

/** How the words of a new slide look: like the presentation it joins, or else as the station's defaults say. */
export function startingLook(settings: Settings, slides: Item[] = [], own: Typography = {}): Typography {
  const carried = carriedLook(slides);
  if (carried) return carried;
  const font = settingsFont(settings.fontFamily), scale = settings.globalFontScale;
  return { size: scale === 1 ? 'lg' : nearestStep(scale), align: 'center', weight: 500, ...(font === 'inter' ? {} : { fontFamily: font }), ...(scale === 1 ? {} : { scale }), ...own };
}
