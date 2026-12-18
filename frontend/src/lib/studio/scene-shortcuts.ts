import type { StudioScene, StudioSource } from '../../../../shared/production';
import { keys, keyPlatform, type KeyPlatform } from '../platform-keys';

/** Controller-local explicit Studio commands. These never publish channel cues. */
export interface SceneShortcut {
  sceneId: string;
  code: string;
  alt: boolean;
  transition: 'cut' | 'fade';
  durationMs: number;
}
export interface SceneShortcutKey {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  getModifierState?: (key: string) => boolean;
}
export const SCENE_SHORTCUT_STORAGE = 'lumen.studio.scene-shortcuts.v1';
const letterOrNumber = /^(Key[A-Z]|Digit[1-9])$/;
// Conservatively reserve navigation, developer tools, clipboard, screenshots,
// and common platform/window commands on both platforms.
const reserved = new Set(['KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyM', 'KeyN', 'KeyO', 'KeyP', 'KeyQ', 'KeyR', 'KeyS', 'KeyT', 'KeyU', 'KeyV', 'KeyW', 'KeyY', 'KeyZ', 'Digit3', 'Digit4', 'Digit5', 'Digit6']);
const reservedWithAlt = new Set(['KeyC', 'KeyI', 'KeyJ', 'KeyN', 'KeyP', 'KeyQ', 'KeyR', 'KeyT', 'KeyV', 'KeyW', 'Digit3', 'Digit4', 'Digit5', 'Digit6']);
export function sceneShortcutProblem(key: SceneShortcutKey): string | null {
  if (key.isComposing || key.getModifierState?.('AltGraph')) return 'Finish typing before recording a shortcut.';
  if (!(key.ctrlKey || key.metaKey) || !key.shiftKey || (key.ctrlKey && key.metaKey) || !letterOrNumber.test(key.code)) {
    return `Use ${keys('mod+shift')} with a letter or number. Add ${keys('alt')} if needed.`;
  }
  if ((key.altKey ? reservedWithAlt : reserved).has(key.code)) return `That combination is reserved by the browser or system. Try ${keys('mod+shift+1')}, 2, 7, 8 or 9.`;
  return null;
}
export function sceneShortcutMatches(binding: SceneShortcut, key: SceneShortcutKey): boolean {
  return !sceneShortcutProblem(key) && binding.code === key.code && binding.alt === key.altKey;
}
/** The binding as a platform-neutral combination, such as "mod+shift+alt+l". */
export function sceneShortcutCombo(binding: Pick<SceneShortcut, 'code' | 'alt'>): string {
  return `mod+shift+${binding.alt ? 'alt+' : ''}${binding.code.replace(/^(Key|Digit)/, '').toLowerCase()}`;
}
/** "⌥⇧⌘L" on a Mac, "Ctrl+Alt+Shift+L" on Windows. */
export function sceneShortcutLabel(binding: Pick<SceneShortcut, 'code' | 'alt'>, platform: KeyPlatform = keyPlatform): string {
  return keys(sceneShortcutCombo(binding), platform);
}
export function normalizeSceneShortcuts(raw: unknown): SceneShortcut[] {
  if (!Array.isArray(raw)) return [];
  const result: SceneShortcut[] = [];
  for (const value of raw.slice(0, 100)) {
    if (!value || typeof value !== 'object' || typeof value.sceneId !== 'string' || !value.sceneId || value.sceneId.length > 100 ||
      typeof value.code !== 'string' || typeof value.alt !== 'boolean' || !['cut', 'fade'].includes(value.transition) ||
      sceneShortcutProblem({ code: value.code, altKey: value.alt, ctrlKey: true, metaKey: false, shiftKey: true })) continue;
    if (result.some(item => item.sceneId === value.sceneId || item.code === value.code && item.alt === value.alt)) continue;
    const durationMs = Number.isInteger(value.durationMs) ? Math.max(100, Math.min(3000, value.durationMs)) : 300;
    result.push({ sceneId: value.sceneId, code: value.code, alt: value.alt, transition: value.transition, durationMs });
  }
  return result;
}
const popups = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]:not([data-channel-search-results]), [data-studio-layer-menu], [data-animation-editor]';
/** Typing, open menus/modals and local animation rehearsal must stay local.
 * Persistent Scripture/Lyrics result lists are content, not open popups: they must
 * not disable Studio/Multiview controls elsewhere in the same workspace. */
export function sceneShortcutSurfaceBlocked(target: Element | null, root: Pick<Document, 'querySelector' | 'querySelectorAll'>, rehearsing: boolean): boolean {
  if (rehearsing || target?.closest('input, textarea, select, summary, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], [role="spinbutton"], [role="menu"], [role="listbox"]:not([data-channel-search-results]), [role="menuitem"]')) return true;
  const multiview = target?.closest('[data-workspace-utility="multiview"]');
  const workspace = '.workspace-dialog-layer[role="dialog"]';
  if (!multiview?.closest(workspace)) return !!target?.closest('[role="dialog"]') || !!root.querySelector(popups);
  // Floating Multiview shares the active workspace's focus scope. Its own
  // controls may operate while Notes stays open; typing and unrelated popups
  // still block takes. Never grant this exception to the rest of the dialog.
  return Array.from(root.querySelectorAll(popups)).some(surface => !surface.matches(workspace) || !surface.contains(multiview));
}

/** Studio undo/redo: ⌘Z or Ctrl+Z undoes; ⌘⇧Z or Ctrl+Shift+Z redoes, and so
 * does Ctrl+Y outside the Mac. Layouts without Latin letters use the Z/Y keys. */
export function sceneHistoryShortcut(key: SceneShortcutKey & { key: string }, mac: boolean): 'undo' | 'redo' | null {
  if (key.isComposing || key.getModifierState?.('AltGraph') || key.altKey || key.ctrlKey === key.metaKey) return null;
  const letter = /^[a-z]$/i.test(key.key) ? key.key.toLowerCase()
    : /^\p{L}$/u.test(key.key) && /^Key[YZ]$/.test(key.code) ? key.code.slice(3).toLowerCase() : '';
  if (letter === 'z') return key.shiftKey ? 'redo' : 'undo';
  return letter === 'y' && !mac && key.ctrlKey && !key.shiftKey ? 'redo' : null;
}
const nonTextInputs = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);
/** Reka's positioned popovers (fill, colour, text design) are not modal: they edit the scene live. */
const popover = '[data-reka-popper-content-wrapper] > [role="dialog"]';
/** Undo yields to fields that keep the browser's own text undo, to rehearsals and
 * to modal dialogs, menus and lists. A slider, colour, select, button or popover
 * has no text undo, so ⌘Z there undoes the change it just made to the scene. */
export function sceneHistorySurfaceBlocked(target: Element | null, root: Pick<Document, 'querySelector' | 'querySelectorAll'>, rehearsing: boolean): boolean {
  const input = target?.closest('input') as HTMLInputElement | null | undefined;
  if (rehearsing || (input && !nonTextInputs.has(String(input.type || 'text').toLowerCase())) ||
    target?.closest('textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"], [role="menu"], [role="listbox"]:not([data-channel-search-results]), [role="menuitem"]')) return true;
  const dialog = target?.closest('[role="dialog"]');
  return (!!dialog && !dialog.matches(popover)) || Array.from(root.querySelectorAll(popups)).some(surface => !surface.matches(popover));
}

/** A rapid Send live → Take must not get ahead of the cue's server commit.
 * Private preparation is intentionally unrelated and never blocks a Take. */
export function sceneHasPendingChannelPublication(scene: Pick<StudioScene, 'layers'> | null | undefined,
  sources: readonly Pick<StudioSource, 'id' | 'kind' | 'channelId'>[], publishing: Readonly<Record<string, boolean>>): boolean {
  if (!scene) return false;
  const used = new Set(scene.layers.filter(layer => layer.kind === 'source').map(layer => layer.sourceId));
  return sources.some(source => used.has(source.id) && source.kind === 'channel' && !!source.channelId && !!publishing[source.channelId]);
}
