import { defineStore } from 'pinia';
import { watch } from 'vue';
import { useIdentityStore } from './identity';
import { createNotesEditorMemory, type SuspendedNotesEditor } from '@/lib/notes-editor-memory';

/** Remembers, per channel, the Notes editor to reopen when the operator comes
 * back from another channel or Studio. In memory only, for this app session;
 * the draft itself is saved on the station before the operator leaves. */
export const useNotesEditorStore = defineStore('notes-editor', () => {
  const identity = useIdentityStore();
  const memory = createNotesEditorMemory();
  watch(() => identity.me?.id, memory.clear, { flush: 'sync' });
  window.addEventListener('lumen:data-cleared', memory.clear);
  return {
    remember(home: string, editor: SuspendedNotesEditor) { if (identity.isAuthenticated) memory.remember(home, editor); },
    peek: memory.peek,
    forget: memory.forget,
  };
});
