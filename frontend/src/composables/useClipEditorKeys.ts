import { onBeforeUnmount, onMounted } from 'vue';
import { editableKeyboardTarget, hasKeyboardPopup, interactiveKeyboardTarget, isPrimaryKey } from '@/lib/keyboard-scope';

interface Commands {
  /** Signed in, loaded and not behind a dialog. */
  active: () => boolean;
  save: () => void; undo: () => void; redo: () => void; duplicate: () => void;
  toggle: () => void; pause: () => void;
  /** Moves the playhead by this much, paused. */
  step: (ms: number) => void;
  seekTo: (end: boolean) => void;
  split: () => void; transition: () => void; remove: () => void;
  trim: (side: 'in' | 'out') => void;
  /** Closes the topmost thing; false when nothing was open. */
  escape: () => boolean;
}
// Clips, picture items and the playhead keep the editor's keys; every other control keeps its own.
const EDITOR_TARGETS = '.nle-timeline-item, [data-preview-item], [data-timeline-playhead], .transcript-word';

/** The clip editor's keyboard: Space plays, S splits, I and O trim, J K L shuttle, arrows step frames. */
export function useClipEditorKeys(commands: Commands) {
  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.getModifierState('AltGraph') || hasKeyboardPopup() || !commands.active()) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (isPrimaryKey(event, 's')) { event.preventDefault(); if (!event.repeat) commands.save(); return; }
    // The playhead owns its arrows but is not a text field: the other shortcuts still work on it.
    if (target?.closest(editableKeyboardTarget) && !target.closest('[data-timeline-playhead]')) return;
    if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) { if (commands.escape()) event.preventDefault(); return; }
    if (target?.closest(interactiveKeyboardTarget) && !target.closest(EDITOR_TARGETS)) return;
    if (isPrimaryKey(event, 'z', true)) { event.preventDefault(); if (event.shiftKey) commands.redo(); else commands.undo(); return; }
    if (isPrimaryKey(event, 'd')) { event.preventDefault(); if (!event.repeat) commands.duplicate(); return; }
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    const key = event.key.toLowerCase(), done = () => event.preventDefault();
    if (event.code === 'Space') { done(); commands.toggle(); }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { done(); commands.step((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1000 : 1000 / 30)); }
    else if (event.key === 'Home' || event.key === 'End') { done(); commands.seekTo(event.key === 'End'); }
    else if (key === 'j' || key === 'l') { done(); commands.step(key === 'j' ? -1000 : 1000); }
    else if (key === 'k') { done(); commands.pause(); }
    else if (key === 's') { done(); commands.split(); }
    else if (key === 't') { done(); commands.transition(); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { done(); commands.remove(); }
    else if (key === 'i' || key === 'o') { done(); commands.trim(key === 'i' ? 'in' : 'out'); }
  }
  onMounted(() => document.addEventListener('keydown', keydown));
  onBeforeUnmount(() => document.removeEventListener('keydown', keydown));
}
