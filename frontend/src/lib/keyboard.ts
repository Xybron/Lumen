import { useEventListener } from '@vueuse/core';
import { hasKeyboardPopup, interactiveKeyboardTarget } from './keyboard-scope';

export type ShortcutHandler = (e: KeyboardEvent) => void;

// Centralized keyboard dispatcher. Skips events fired into editable surfaces so
// typing in the Edit dialog doesn't toggle playback under the operator's hands.
export function useShortcuts(map: Record<string, ShortcutHandler>) {
  useEventListener(document, 'keydown', (e: KeyboardEvent) => {
    // This map contains unmodified shortcuts. Dedicated commands such as
    // Cmd/Ctrl+Enter must not also advance the presentation underneath them.
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(`${interactiveKeyboardTarget}, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-reka-popper-content-wrapper]`)) return;
    if (hasKeyboardPopup()) return;
    const key = normalizeKey(e);
    const handler = map[key];
    if (handler) {
      e.preventDefault();
      // Held Space must not repeatedly toggle playback (or scroll the page).
      if (!e.repeat) handler(e);
    }
  });
}

function normalizeKey(e: KeyboardEvent): string {
  const k = e.key;
  if (k === ' ') return 'Space';
  if (/^[a-zA-Z]$/.test(k)) return k.toUpperCase();
  if (/^[1-9]$/.test(k)) return k;
  return k;
}
