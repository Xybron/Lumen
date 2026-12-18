import { ref } from 'vue';
import type { ShortcutSectionId } from '@/lib/keyboard-shortcuts';

/** One Keyboard shortcuts list for all of Lumen, opened with ?, the ⋯ menu or
 * Presentation's keyboard button. With no section it opens on this page. */
export const keyboardShortcutsOpen = ref(false);
export const keyboardShortcutsSection = ref<ShortcutSectionId | null>(null);

export function openKeyboardShortcuts(section: ShortcutSectionId | null = null) {
  keyboardShortcutsSection.value = section;
  keyboardShortcutsOpen.value = true;
}
