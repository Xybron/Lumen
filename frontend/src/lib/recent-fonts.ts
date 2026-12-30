import { ref } from 'vue';
import { fontById } from '../../../shared/fonts.js';

const KEY = 'lumen:recent-fonts', KEPT = 6;
function read(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string' && !!fontById(id)).slice(0, KEPT) : [];
  } catch { return []; }
}
/** The fonts chosen last on this computer, newest first. */
export const recentFonts = ref(read());
export function rememberFont(id: string) {
  recentFonts.value = [id, ...recentFonts.value.filter(other => other !== id)].slice(0, KEPT);
  try { localStorage.setItem(KEY, JSON.stringify(recentFonts.value)); } catch { /* only a convenience */ }
}
